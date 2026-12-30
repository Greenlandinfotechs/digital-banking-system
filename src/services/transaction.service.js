/**
 * Transaction history (statement) and transaction status query (TSQ).
 *
 * DATA PRIVACY: every query starts from the logged-in customer's OWN account and only reads
 * ledger entries posted to that account. A customer can therefore only ever see their own leg
 * of a transfer, and a reference that belongs to someone else simply returns 404 (not 403,
 * which would confirm that the reference exists).
 */
const db = require('../db/knex');
const config = require('../config');
const nibss = require('./nibss.client');
const transferService = require('./transfer.service');
const AppError = require('../utils/AppError');
const { toNaira } = require('../utils/money');

async function getOwnAccount(customerId) {
  const account = await db('accounts').where({ customer_id: customerId }).first();
  if (!account) throw AppError.notFound('You do not have an account yet. Open one with POST /api/v1/accounts');
  return account;
}

/** Who was on the other side of this entry, from the viewer's point of view */
function counterparty(row, ownAccountNumber) {
  if (row.type === 'ACCOUNT_OPENING') return { accountName: config.nibss.bankName, accountNumber: null, bankCode: config.nibss.bankCode };
  const theyAreDestination = row.source_account === ownAccountNumber;
  return theyAreDestination
    ? { accountNumber: row.destination_account, accountName: row.destination_account_name, bankCode: row.destination_bank_code }
    : { accountNumber: row.source_account, accountName: row.source_account_name, bankCode: row.source_bank_code };
}

// ---------- Statement ----------
async function getStatement(customerId, { page, limit, direction, from, to }) {
  const account = await getOwnAccount(customerId);

  const base = db('ledger_entries as le')
    .join('transactions as t', 't.id', 'le.transaction_id')
    .where('le.account_id', account.id); // <- the privacy boundary
  if (direction) base.andWhere('le.direction', direction);
  if (from) base.andWhere('le.created_at', '>=', from);
  if (to) base.andWhereRaw("le.created_at < (?::date + interval '1 day')", [to]);

  const [{ count }] = await base.clone().count('* as count');
  const [totals] = await base.clone().select(
    db.raw("coalesce(sum(case when le.direction = 'CREDIT' then le.amount else 0 end), 0)::bigint as credits"),
    db.raw("coalesce(sum(case when le.direction = 'DEBIT' then le.amount else 0 end), 0)::bigint as debits"),
  );

  const rows = await base.clone()
    .select(
      'le.id', 'le.direction', 'le.amount', 'le.balance_after', 'le.narration', 'le.created_at',
      't.reference', 't.type', 't.status', 't.nibss_transaction_id',
      't.source_account', 't.source_account_name', 't.source_bank_code',
      't.destination_account', 't.destination_account_name', 't.destination_bank_code',
    )
    .orderBy('le.id', 'desc')
    .limit(limit)
    .offset((page - 1) * limit);

  return {
    account: { accountNumber: account.account_number, accountName: account.account_name },
    summary: { totalCredits: toNaira(totals.credits), totalDebits: toNaira(totals.debits), closingBalance: toNaira(account.ledger_balance) },
    transactions: rows.map((r) => ({
      reference: r.reference,
      date: r.created_at,
      type: transferService.PUBLIC_TYPE[r.type] || r.type,
      status: r.status,
      direction: r.direction,
      amount: toNaira(r.amount),
      balanceAfter: toNaira(r.balance_after),
      narration: r.narration,
      counterparty: counterparty(r, account.account_number),
      nibssReference: r.nibss_transaction_id,
    })),
    pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) },
  };
}

// ---------- Transaction status query ----------
async function findOwnTransaction(accountId, reference) {
  return db('transactions as t')
    .where('t.reference', reference)
    .whereExists(
      db('ledger_entries as le').select(db.raw(1))
        .whereRaw('le.transaction_id = t.id')
        .andWhere('le.account_id', accountId),
    )
    .first('t.*');
}

/**
 * Returns the transaction if it touched the customer's account.
 * If it is still PENDING and NIBSS gave us a reference, ask NIBSS for the final status
 * and settle it (complete or reverse). That is the "TSQ" every Nigerian bank runs.
 */
async function getStatus(customerId, reference) {
  const account = await getOwnAccount(customerId);
  let tx = await findOwnTransaction(account.id, reference);
  if (!tx) throw AppError.notFound('Transaction not found');

  let checkedWithNibss = false;
  if (tx.status === 'PENDING' && tx.nibss_transaction_id) {
    try {
      const result = await nibss.getTransaction(tx.nibss_transaction_id);
      checkedWithNibss = true;
      const status = String(result?.status || '').toUpperCase();
      if (status === 'SUCCESS') tx = await transferService.completeTransfer(tx.id, { raw: result });
      else if (status === 'FAILED') tx = await transferService.failTransfer(tx.id, { reason: 'Failed at NIBSS', raw: result });
    } catch (err) {
      if (err.name !== 'NibssError') throw err;
      // NIBSS unreachable: report what we know; the transfer stays safely PENDING
    }
  }

  const transfer = transferService.toPublicTransfer(tx);
  return {
    transaction: { ...transfer, direction: tx.source_account === account.account_number && tx.type !== 'ACCOUNT_OPENING' ? 'DEBIT' : 'CREDIT' },
    checkedWithNibss,
    note: tx.status === 'PENDING'
      ? (tx.nibss_transaction_id ? 'NIBSS has not confirmed this transfer yet. Check again shortly' : 'NIBSS did not respond when this transfer was sent. It will be resolved by reconciliation; your money is held safely until then')
      : undefined,
  };
}

module.exports = { getStatement, getStatus };