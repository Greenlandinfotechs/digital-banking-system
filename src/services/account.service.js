/**
 * Account opening and account details.
 *
 * openAccount flow
 *  1. Lock the customer row, so two "open account" clicks cannot both proceed
 *  2. Must be KYC VERIFIED and must not already have an account (max 1 per customer)
 *  3. Ask NIBSS to create the NUBAN with the decrypted BVN/NIN
 *     - If NIBSS says the BVN/NIN is already linked (e.g. a previous attempt timed out after NIBSS
 *       created it), recover that account from NIBSS's account list instead of failing forever
 *  4. Save the account and post the N15,000 opening balance through the double-entry ledger
 *  5. All local writes happen in ONE database transaction
 */
const db = require('../db/knex');
const config = require('../config');
const nibss = require('./nibss.client');
const ledger = require('./ledger.service');
const audit = require('./audit.service');
const AppError = require('../utils/AppError');
const { decrypt } = require('../utils/crypto');
const { toKobo, toNaira } = require('../utils/money');
const { generateReference } = require('../utils/reference');

const OPENING_BONUS_NAIRA = 15000;

function toPublicAccount(a) {
  return {
    accountNumber: a.account_number,
    accountName: a.account_name,
    bankCode: a.bank_code,
    bankName: config.nibss.bankName,
    currency: a.currency,
    status: a.status,
    ledgerBalance: toNaira(a.ledger_balance),
    availableBalance: toNaira(a.available_balance),
    openedAt: a.created_at,
  };
}

async function createAtNibss(customer, kycId) {
  try {
    return await nibss.createAccount({ kycType: customer.kyc_type, kycID: kycId, dob: customer.dob });
  } catch (err) {
    const alreadyLinked = err.name === 'NibssError' && err.nibssStatus === 400 && /already linked/i.test(err.message);
    if (!alreadyLinked) throw err;

    // Recovery: find the account NIBSS already created for this BVN/NIN under our bank
    const list = await nibss.listAccounts();
    const accounts = Array.isArray(list) ? list : list.accounts || [];
    const existing = accounts.find((a) => String(a.kycID) === kycId);
    if (!existing) throw AppError.conflict(`This ${customer.kyc_type} is already linked to an account at another bank`);
    return { ...existing, recovered: true };
  }
}

async function openAccount(customerId, ctx) {
  return db.transaction(async (trx) => {
    const customer = await trx('customers').where({ id: customerId }).forUpdate().first();
    if (!customer) throw AppError.notFound('Customer not found');
    if (customer.kyc_status !== 'VERIFIED') throw AppError.forbidden('Complete BVN or NIN verification before opening an account');

    const existing = await trx('accounts').where({ customer_id: customerId }).first();
    if (existing) throw AppError.conflict('You already have an account. Each customer can have only one account');

    const kycId = decrypt(customer.kyc_id_encrypted);
    const nibssAccount = await createAtNibss(customer, kycId);

    const accountNumber = String(nibssAccount.accountNumber || '');
    if (!/^\d{10}$/.test(accountNumber) || !accountNumber.startsWith(config.nibss.bankCode)) {
      throw AppError.upstream('NIBSS returned an invalid account number', { accountNumber });
    }

    const [account] = await trx('accounts').insert({
      customer_id: customerId,
      account_number: accountNumber,
      account_name: nibssAccount.accountName || `${customer.first_name} ${customer.last_name}`,
      bank_code: config.nibss.bankCode,
    }).returning('*');

    // Opening balance: mirror what NIBSS credited, so both ledgers start equal
    const openingKobo = toKobo(nibssAccount.recovered ? OPENING_BONUS_NAIRA : (nibssAccount.balance ?? OPENING_BONUS_NAIRA));
    const reference = generateReference('AO');
    await ledger.postTransaction(trx, {
      reference,
      initiated_by: customerId,
      type: 'ACCOUNT_OPENING',
      status: 'SUCCESS',
      amount: openingKobo,
      destination_account: accountNumber,
      destination_account_name: account.account_name,
      destination_bank_code: config.nibss.bankCode,
      narration: 'Account opening bonus',
      metadata: { nibss: { accountNumber, recovered: Boolean(nibssAccount.recovered) } },
      completed_at: trx.fn.now(),
    }, [
      { glCode: 'OPENING_BONUS_EXPENSE', direction: 'DEBIT', amount: openingKobo, narration: 'Account opening bonus' },
      { accountId: account.id, direction: 'CREDIT', amount: openingKobo, narration: 'Account opening bonus' },
    ]);

    await audit.log({
      actorType: 'CUSTOMER', actorId: customerId, action: 'ACCOUNT_OPENED', entityType: 'account', entityId: account.id,
      metadata: { accountNumber, reference, recovered: Boolean(nibssAccount.recovered) }, ...ctx,
    });

    const fresh = await trx('accounts').where({ id: account.id }).first();
    return toPublicAccount(fresh);
  });
}

async function getMyAccount(customerId) {
  const account = await db('accounts').where({ customer_id: customerId }).first();
  if (!account) throw AppError.notFound('You do not have an account yet. Open one with POST /api/v1/accounts');
  return toPublicAccount(account);
}

async function getBalance(customerId) {
  const account = await db('accounts').where({ customer_id: customerId }).first();
  if (!account) throw AppError.notFound('You do not have an account yet. Open one with POST /api/v1/accounts');

  // Money already taken from the balance but still waiting for NIBSS confirmation
  const [{ pending }] = await db('transactions')
    .where({ source_account: account.account_number, status: 'PENDING' })
    .sum({ pending: 'amount' });

  return {
    accountNumber: account.account_number,
    accountName: account.account_name,
    currency: account.currency,
    ledgerBalance: toNaira(account.ledger_balance),
    availableBalance: toNaira(account.available_balance),
    pendingOutgoing: toNaira(pending || 0),
    asOf: new Date().toISOString(),
  };
}

module.exports = { openAccount, getMyAccount, getBalance, toPublicAccount };