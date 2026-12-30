/**
 * Inward transfers: another bank sends money to one of our customers.
 * NIBSS POSTs a notification to our webhook URL after the transfer has succeeded on its side.
 *
 * Security: the webhook is a public URL, so anyone could POST a fake "you received N1,000,000".
 *  1. The URL contains a long secret (WEBHOOK_SECRET) that only NIBSS knows (we registered it).
 *  2. We NEVER trust the payload: we ask NIBSS for the transaction by reference (TSQ) and credit
 *     only what NIBSS itself confirms: status SUCCESS, same receiver, same amount.
 *  3. The NIBSS reference is UNIQUE in our database, so a repeated notification cannot credit twice.
 */
const db = require('../db/knex');
const config = require('../config');
const nibss = require('./nibss.client');
const ledger = require('./ledger.service');
const audit = require('./audit.service');
const { toKobo } = require('../utils/money');
const { generateReference } = require('../utils/reference');

const log = (action, metadata) => audit.log({ actorType: 'NIBSS', action, entityType: 'webhook', metadata });

async function processInward(payload) {
  const { reference, senderAccount, receiverAccount, amount } = payload.data;

  // 1. Already recorded? (repeat notification, or one of our own transfers)
  const existing = await db('transactions').where({ nibss_transaction_id: reference }).first('reference');
  if (existing) return { outcome: 'DUPLICATE', reference: existing.reference };

  // 2. Is the receiver one of our customers?
  const receiver = await db('accounts').where({ account_number: receiverAccount }).first();
  if (!receiver) {
    await log('WEBHOOK_IGNORED', { reference, receiverAccount, reason: 'not_our_customer' });
    return { outcome: 'IGNORED', reason: 'Receiver is not a BLU Bank customer' };
  }

  // 3. Sent by one of OUR customers? Then it is our own outward transfer and the transfer
  //    flow credits it. Crediting here too would pay the receiver twice.
  const senderIsOurs = await db('accounts').where({ account_number: senderAccount }).first('id');
  if (senderIsOurs) return { outcome: 'IGNORED', reason: 'Own transfer, settled by the transfer flow' };

  // 4. Never trust the payload: confirm with NIBSS
  let confirmed;
  try {
    confirmed = await nibss.getTransaction(reference);
  } catch (err) {
    if (err.name !== 'NibssError') throw err;
    if (err.nibssStatus === 404) {
      // NIBSS has no such transaction: a forged or mistaken notification
      await log('WEBHOOK_REJECTED', { reference, payload: payload.data, reason: 'unknown_reference' });
      return { outcome: 'REJECTED', reason: 'NIBSS has no record of this transaction' };
    }
    await log('WEBHOOK_DEFERRED', { reference, reason: err.message });
    return { outcome: 'DEFERRED', reason: 'Could not confirm with NIBSS; reconciliation will pick it up' };
  }

  const amountKobo = toKobo(confirmed?.amount);
  const genuine = String(confirmed?.status).toUpperCase() === 'SUCCESS'
    && confirmed.receiverAccount === receiverAccount
    && amountKobo === toKobo(amount);
  if (!genuine) {
    await log('WEBHOOK_REJECTED', { reference, payload: payload.data, nibss: confirmed });
    return { outcome: 'REJECTED', reason: 'Notification does not match the NIBSS record' };
  }

  // Best effort: the sender's name for the customer's statement
  let senderName = null;
  try { senderName = (await nibss.nameEnquiry(senderAccount))?.accountName || null; } catch { /* not critical */ }

  // 5. Credit the customer: NIBSS settlement -> customer
  try {
    const tx = await db.transaction((trx) => ledger.postTransaction(trx, {
      reference: generateReference('INW'),
      type: 'INTER_TRANSFER_IN',
      status: 'SUCCESS',
      amount: amountKobo,
      source_account: senderAccount,
      source_account_name: senderName,
      source_bank_code: senderAccount.slice(0, 3),
      destination_account: receiverAccount,
      destination_account_name: receiver.account_name,
      destination_bank_code: config.nibss.bankCode,
      narration: `Transfer from ${senderName || senderAccount}`,
      nibss_transaction_id: reference,
      nibss_status: 'SUCCESS',
      metadata: { webhook: payload.data, nibss: confirmed },
      completed_at: trx.fn.now(),
    }, [
      { glCode: 'NIBSS_SETTLEMENT', direction: 'DEBIT', amount: amountKobo, narration: `Inward ${reference}` },
      { accountId: receiver.id, direction: 'CREDIT', amount: amountKobo, narration: `Transfer from ${senderName || senderAccount}` },
    ]));

    await audit.log({
      actorType: 'NIBSS', action: 'INWARD_CREDITED', entityType: 'transaction', entityId: tx.id,
      metadata: { reference: tx.reference, nibssReference: reference, amount: amountKobo, receiverAccount },
    });
    return { outcome: 'CREDITED', reference: tx.reference };
  } catch (err) {
    if (err.code === '23505') return { outcome: 'DUPLICATE' }; // same notification arrived twice at once
    throw err;
  }
}

module.exports = { processInward };