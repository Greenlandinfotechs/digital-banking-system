/**
 * Name enquiry and funds transfer (intra-bank and inter-bank).
 *
 * Every transfer moves through three phases, so money is never lost or created
 * even if NIBSS is slow, fails, or never answers:
 *
 *  PHASE 1  (our DB, committed)   DEBIT sender  -> CREDIT TRANSFER_SUSPENSE      status PENDING
 *           The money leaves the sender's balance at once, so it cannot be spent twice.
 *  PHASE 2  call NIBSS /api/transfer
 *  PHASE 3  depends on the NIBSS outcome:
 *     success            intra: DEBIT SUSPENSE -> CREDIT recipient            status SUCCESS
 *                        inter: DEBIT SUSPENSE -> CREDIT NIBSS_SETTLEMENT     status SUCCESS
 *     definite failure   DEBIT SUSPENSE -> CREDIT sender (money returned)     status FAILED
 *     no answer          leave it PENDING: the money may have moved. A status query later decides.
 *
 * Intra-bank transfers are mirrored to NIBSS too, because NIBSS keeps its own balance for every
 * account; skipping it would let the two ledgers drift apart.
 */
const db = require('../db/knex');
const config = require('../config');
const nibss = require('./nibss.client');
const ledger = require('./ledger.service');
const audit = require('./audit.service');
const AppError = require('../utils/AppError');
const { toKobo, toNaira } = require('../utils/money');
const { generateReference } = require('../utils/reference');

const SUSPENSE = 'TRANSFER_SUSPENSE';
const SETTLEMENT = 'NIBSS_SETTLEMENT';

const isOwnBank = (accountNumber) => accountNumber.startsWith(config.nibss.bankCode);

const PUBLIC_TYPE = {
  INTRA_TRANSFER: 'INTRA_BANK',
  INTER_TRANSFER_OUT: 'INTER_BANK',
  INTER_TRANSFER_IN: 'INTER_BANK',
  ACCOUNT_OPENING: 'ACCOUNT_OPENING',
  REVERSAL: 'REVERSAL',
};

function toPublicTransfer(tx) {
  return {
    reference: tx.reference,
    status: tx.status,
    type: PUBLIC_TYPE[tx.type] || tx.type,
    amount: toNaira(tx.amount),
    currency: tx.currency,
    narration: tx.narration,
    sourceAccount: tx.source_account,
    destination: {
      accountNumber: tx.destination_account,
      accountName: tx.destination_account_name,
      bankCode: tx.destination_bank_code,
    },
    nibssReference: tx.nibss_transaction_id,
    failureReason: tx.failure_reason,
    createdAt: tx.created_at,
    completedAt: tx.completed_at,
  };
}

// ---------- Name enquiry ----------
async function resolveRecipient(accountNumber) {
  if (isOwnBank(accountNumber)) {
    // Our own customers are answered from our own database, like a real bank
    const account = await db('accounts').where({ account_number: accountNumber }).first();
    if (!account) throw AppError.notFound('Account not found');
    if (account.status !== 'ACTIVE') throw AppError.badRequest('This account cannot receive funds');
    return { accountNumber, accountName: account.account_name, bankCode: account.bank_code, bankName: config.nibss.bankName, internal: true, accountId: account.id };
  }

  try {
    const result = await nibss.nameEnquiry(accountNumber);
    if (!result?.accountName) throw AppError.notFound('Account not found');
    return {
      accountNumber,
      accountName: result.accountName,
      bankCode: result.bankCode || accountNumber.slice(0, 3),
      bankName: result.bankName || null, // the live API does not return bankName
      internal: false,
    };
  } catch (err) {
    if (err.name === 'NibssError' && err.nibssStatus === 404) throw AppError.notFound('Account not found');
    throw err;
  }
}

async function nameEnquiry(accountNumber) {
  const r = await resolveRecipient(accountNumber);
  return { accountNumber: r.accountNumber, accountName: r.accountName, bankCode: r.bankCode, bankName: r.bankName, isBluBank: r.internal };
}

// ---------- Phase 3 outcomes (also used later by the status checker) ----------

/** NIBSS confirmed: deliver the money out of suspense. Safe to call twice. */
async function completeTransfer(transactionId, { nibssReference, raw } = {}) {
  return db.transaction(async (trx) => {
    const tx = await trx('transactions').where({ id: transactionId }).forUpdate().first();
    if (tx.status !== 'PENDING') return tx; // already settled: do nothing (idempotent)

    let creditLeg;
    if (tx.type === 'INTRA_TRANSFER') {
      const recipient = await trx('accounts').where({ account_number: tx.destination_account }).first();
      creditLeg = { accountId: recipient.id, direction: 'CREDIT', amount: tx.amount, narration: `Transfer from ${tx.source_account_name}` };
    } else {
      creditLeg = { glCode: SETTLEMENT, direction: 'CREDIT', amount: tx.amount, narration: `Outward transfer ${tx.reference}` };
    }

    await ledger.postEntries(trx, tx.id, [
      { glCode: SUSPENSE, direction: 'DEBIT', amount: tx.amount, narration: `Release ${tx.reference}` },
      creditLeg,
    ]);

    const [updated] = await trx('transactions').where({ id: tx.id }).update({
      status: 'SUCCESS',
      nibss_transaction_id: nibssReference || tx.nibss_transaction_id,
      nibss_status: 'SUCCESS',
      failure_reason: null,
      completed_at: trx.fn.now(),
      updated_at: trx.fn.now(),
      metadata: trx.raw('metadata || ?::jsonb', [JSON.stringify({ nibssResponse: raw ?? null })]),
    }).returning('*');
    return updated;
  });
}

/** NIBSS definitely did not move the money: return it to the sender. Safe to call twice. */
async function failTransfer(transactionId, { reason, raw } = {}) {
  return db.transaction(async (trx) => {
    const tx = await trx('transactions').where({ id: transactionId }).forUpdate().first();
    if (tx.status !== 'PENDING') return tx;

    const sender = await trx('accounts').where({ account_number: tx.source_account }).first();
    await ledger.postEntries(trx, tx.id, [
      { glCode: SUSPENSE, direction: 'DEBIT', amount: tx.amount, narration: `Reversal ${tx.reference}` },
      { accountId: sender.id, direction: 'CREDIT', amount: tx.amount, narration: `Reversal: ${reason}`.slice(0, 200) },
    ]);

    const [updated] = await trx('transactions').where({ id: tx.id }).update({
      status: 'FAILED',
      nibss_status: 'FAILED',
      failure_reason: String(reason).slice(0, 255),
      completed_at: trx.fn.now(),
      updated_at: trx.fn.now(),
      metadata: trx.raw('metadata || ?::jsonb', [JSON.stringify({ nibssResponse: raw ?? null })]),
    }).returning('*');
    return updated;
  });
}

/** A 4xx from NIBSS means it rejected the request, so no money moved. Anything else is "unknown". */
const isDefiniteFailure = (err) => err.name === 'NibssError' && err.nibssStatus >= 400 && err.nibssStatus < 500 && err.nibssStatus !== 408;

// ---------- Transfer ----------
async function findByIdempotencyKey(customerId, key) {
  if (!key) return null;
  return db('transactions').where({ initiated_by: customerId, idempotency_key: key }).first();
}

async function transfer(customerId, { destinationAccount, amount, narration }, idempotencyKey, ctx) {
  const sender = await db('accounts').where({ customer_id: customerId }).first();
  if (!sender) throw AppError.notFound('You do not have an account yet. Open one with POST /api/v1/accounts');

  // Same Idempotency-Key as an earlier request: return that result, do NOT send money again
  const previous = await findByIdempotencyKey(customerId, idempotencyKey);
  if (previous) return { tx: previous, replayed: true };

  if (destinationAccount === sender.account_number) throw AppError.badRequest('You cannot transfer to your own account');

  const amountKobo = toKobo(amount);
  if (sender.available_balance < amountKobo) throw AppError.badRequest('Insufficient funds');

  const recipient = await resolveRecipient(destinationAccount);
  const type = recipient.internal ? 'INTRA_TRANSFER' : 'INTER_TRANSFER_OUT';
  const reference = generateReference('TRF');
  const text = narration || `Transfer to ${recipient.accountName}`;

  // PHASE 1: reserve the money (sender -> suspense) and record the transfer as PENDING
  let tx;
  try {
    tx = await db.transaction((trx) => ledger.postTransaction(trx, {
      reference,
      initiated_by: customerId,
      idempotency_key: idempotencyKey || null,
      type,
      status: 'PENDING',
      amount: amountKobo,
      source_account: sender.account_number,
      source_account_name: sender.account_name,
      source_bank_code: sender.bank_code,
      destination_account: recipient.accountNumber,
      destination_account_name: recipient.accountName,
      destination_bank_code: recipient.bankCode,
      narration: text,
    }, [
      { accountId: sender.id, direction: 'DEBIT', amount: amountKobo, narration: text },
      { glCode: SUSPENSE, direction: 'CREDIT', amount: amountKobo, narration: `Hold ${reference}` },
    ]));
  } catch (err) {
    // Two identical requests raced: the unique (initiated_by, idempotency_key) index stopped the second
    if (err.code === '23505' && idempotencyKey) {
      const winner = await findByIdempotencyKey(customerId, idempotencyKey);
      if (winner) return { tx: winner, replayed: true };
    }
    throw err;
  }

  await audit.log({
    actorType: 'CUSTOMER', actorId: customerId, action: 'TRANSFER_INITIATED', entityType: 'transaction', entityId: tx.id,
    metadata: { reference, type, amount: amountKobo, destination: recipient.accountNumber }, ...ctx,
  });

  // PHASE 2: ask NIBSS to move the money
  let result;
  try {
    result = await nibss.transfer({ from: sender.account_number, to: recipient.accountNumber, amount: toNaira(amountKobo) });
  } catch (err) {
    if (isDefiniteFailure(err)) {
      tx = await failTransfer(tx.id, { reason: err.message, raw: err.nibssData });
      await audit.log({ actorType: 'NIBSS', action: 'TRANSFER_FAILED', entityType: 'transaction', entityId: tx.id, metadata: { reference, reason: err.message } });
      return { tx };
    }
    // Timeout / network / 5xx: outcome unknown. Keep it PENDING and keep the money in suspense.
    [tx] = await db('transactions').where({ id: tx.id }).update({
      nibss_status: 'UNKNOWN',
      failure_reason: `Awaiting NIBSS confirmation (${err.code || 'NIBSS_ERROR'})`,
      updated_at: db.fn.now(),
    }).returning('*');
    await audit.log({ actorType: 'SYSTEM', action: 'TRANSFER_PENDING', entityType: 'transaction', entityId: tx.id, metadata: { reference, reason: err.code } });
    return { tx };
  }

  // PHASE 3: NIBSS answered
  const nibssReference = result?.reference || result?.transactionId;
  const nibssStatus = String(result?.status || '').toUpperCase();

  if (nibssStatus === 'SUCCESS') {
    tx = await completeTransfer(tx.id, { nibssReference, raw: result });
  } else if (nibssStatus === 'FAILED') {
    tx = await failTransfer(tx.id, { reason: result?.message || 'Rejected by NIBSS', raw: result });
  } else {
    [tx] = await db('transactions').where({ id: tx.id })
      .update({ nibss_transaction_id: nibssReference || null, nibss_status: nibssStatus || 'UNKNOWN', updated_at: db.fn.now() })
      .returning('*');
  }

  await audit.log({ actorType: 'NIBSS', action: `TRANSFER_${tx.status}`, entityType: 'transaction', entityId: tx.id, metadata: { reference, nibssReference } });
  return { tx };
}

async function availableBalance(customerId) {
  const account = await db('accounts').where({ customer_id: customerId }).first('available_balance');
  return account ? toNaira(account.available_balance) : null;
}

module.exports = { nameEnquiry, transfer, completeTransfer, failTransfer, toPublicTransfer, availableBalance, PUBLIC_TYPE };