/**
 * The core banking ledger. Every naira that moves inside the bank goes through postTransaction().
 *
 * Rules
 *  - Always called inside a database transaction (trx): all rows are written, or none are.
 *  - Total debits must equal total credits.
 *  - Balance convention for every account (customer and GL): balance = credits - debits.
 *    Customer deposits therefore go UP on a credit and DOWN on a debit.
 *  - Affected accounts are locked (SELECT ... FOR UPDATE) in a fixed order, so two transfers
 *    touching the same accounts wait for each other instead of corrupting balances or deadlocking.
 *  - A customer balance can never go below zero.
 */
const AppError = require('../utils/AppError');

const signed = (entry) => (entry.direction === 'CREDIT' ? entry.amount : -entry.amount);

function assertBalanced(entries) {
  if (!Array.isArray(entries) || entries.length < 2) throw new Error('A posting needs at least two entries');
  let debits = 0; let credits = 0;
  for (const e of entries) {
    if (!Number.isInteger(e.amount) || e.amount <= 0) throw new Error(`Entry amount must be a positive integer (kobo), got ${e.amount}`);
    if (!['DEBIT', 'CREDIT'].includes(e.direction)) throw new Error(`Invalid direction ${e.direction}`);
    if (Boolean(e.accountId) === Boolean(e.glCode)) throw new Error('Each entry needs exactly one of accountId or glCode');
    if (e.direction === 'DEBIT') debits += e.amount; else credits += e.amount;
  }
  if (debits !== credits) throw new Error(`Unbalanced posting: debits ${debits} != credits ${credits}`);
}

/**
 * Posts balanced entries against an EXISTING transaction row (used for the later legs of a
 * transfer: settlement, delivery to the recipient, or a reversal).
 * @param trx            Knex transaction
 * @param transactionId  id of the row in the transactions table
 * @param entries        [{ accountId | glCode, direction: 'DEBIT'|'CREDIT', amount (kobo), narration }]
 */
async function postEntries(trx, transactionId, entries) {
  assertBalanced(entries);

  // 1. Lock every affected account in a consistent order (prevents deadlocks)
  const accountIds = [...new Set(entries.filter((e) => e.accountId).map((e) => e.accountId))].sort();
  const glCodes = [...new Set(entries.filter((e) => e.glCode).map((e) => e.glCode))].sort();

  const accounts = accountIds.length
    ? await trx('accounts').whereIn('id', accountIds).orderBy('id').forUpdate()
    : [];
  const gls = glCodes.length
    ? await trx('gl_accounts').whereIn('code', glCodes).orderBy('code').forUpdate()
    : [];

  const accountById = new Map(accounts.map((a) => [a.id, { ...a }]));
  const glByCode = new Map(gls.map((g) => [g.code, { ...g }]));
  for (const id of accountIds) if (!accountById.has(id)) throw new Error(`Account ${id} not found`);
  for (const code of glCodes) if (!glByCode.has(code)) throw new Error(`GL account ${code} not found`);

  // 2. Apply each entry and record the running balance
  const ledgerRows = [];
  for (const entry of entries) {
    if (entry.accountId) {
      const account = accountById.get(entry.accountId);
      if (account.status !== 'ACTIVE') throw AppError.forbidden(`Account ${account.account_number} is ${account.status.toLowerCase()}`);
      const newBalance = account.ledger_balance + signed(entry);
      if (newBalance < 0) throw AppError.badRequest('Insufficient funds');
      account.ledger_balance = newBalance;
      account.available_balance += signed(entry);
      ledgerRows.push({ transaction_id: transactionId, account_id: account.id, direction: entry.direction, amount: entry.amount, balance_after: newBalance, narration: entry.narration });
    } else {
      const gl = glByCode.get(entry.glCode);
      gl.balance += signed(entry);
      ledgerRows.push({ transaction_id: transactionId, gl_account_id: gl.id, direction: entry.direction, amount: entry.amount, balance_after: gl.balance, narration: entry.narration });
    }
  }
  await trx('ledger_entries').insert(ledgerRows);

  // 3. Save the new cached balances
  for (const a of accountById.values()) {
    await trx('accounts').where({ id: a.id })
      .update({ ledger_balance: a.ledger_balance, available_balance: a.available_balance, updated_at: trx.fn.now() });
  }
  for (const g of glByCode.values()) {
    await trx('gl_accounts').where({ id: g.id }).update({ balance: g.balance, updated_at: trx.fn.now() });
  }
}

/**
 * Creates a transaction row AND posts its first balanced entries, in the caller's database transaction.
 * @param trx          Knex transaction
 * @param transaction  row for the transactions table (reference, type, status, amount, ...)
 * @param entries      see postEntries
 * @returns the inserted transaction row
 */
async function postTransaction(trx, transaction, entries) {
  assertBalanced(entries); // check before inserting anything
  const [txRow] = await trx('transactions').insert(transaction).returning('*');
  await postEntries(trx, txRow.id, entries);
  return txRow;
}

module.exports = { postTransaction, postEntries, assertBalanced };