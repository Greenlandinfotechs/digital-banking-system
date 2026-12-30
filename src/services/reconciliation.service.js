/**
 * Reconciliation: proves that our books are internally correct AND agree with NIBSS.
 * Real banks run this every night. It never guesses: it settles only what NIBSS confirms
 * by reference, and reports everything else for a human to review.
 *
 *  1. Ledger integrity  debits = credits; every cached balance = sum of its entries;
 *                       TRANSFER_SUSPENSE = sum of PENDING transfers
 *  2. Settle PENDING    transfers that have a NIBSS reference are checked with NIBSS (TSQ)
 *  3. Compare balances  every account: our ledger balance vs the NIBSS balance
 *  4. Account lists     accounts NIBSS has that we do not, and the reverse
 *  5. Resolve (opt-in)  with { resolve: true }, settle a PENDING transfer that NIBSS never answered
 *                       ONLY when the evidence is unambiguous: it is the account's single unresolved
 *                       transfer AND the balance difference equals its amount to the kobo.
 */
const db = require('../db/knex');
const nibss = require('./nibss.client');
const transferService = require('./transfer.service');
const audit = require('./audit.service');
const { toKobo, toNaira } = require('../utils/money');

async function checkLedger() {
  const sums = await db('ledger_entries').select('direction').sum({ total: 'amount' }).groupBy('direction');
  const debits = Number(sums.find((r) => r.direction === 'DEBIT')?.total || 0);
  const credits = Number(sums.find((r) => r.direction === 'CREDIT')?.total || 0);

  const drift = await db('accounts as a')
    .leftJoin('ledger_entries as le', 'le.account_id', 'a.id')
    .groupBy('a.id')
    .select('a.account_number', 'a.ledger_balance')
    .select(db.raw("coalesce(sum(case when le.direction = 'CREDIT' then le.amount else -le.amount end), 0)::bigint as from_entries"))
    .havingRaw("a.ledger_balance <> coalesce(sum(case when le.direction = 'CREDIT' then le.amount else -le.amount end), 0)");

  const suspense = await db('gl_accounts').where({ code: 'TRANSFER_SUSPENSE' }).first('balance');
  const [{ pending }] = await db('transactions')
    .where({ status: 'PENDING' }).whereIn('type', ['INTRA_TRANSFER', 'INTER_TRANSFER_OUT'])
    .sum({ pending: 'amount' });

  return {
    debits: toNaira(debits),
    credits: toNaira(credits),
    balanced: debits === credits,
    cachedBalanceDrift: drift.map((d) => ({ accountNumber: d.account_number, cached: toNaira(d.ledger_balance), fromEntries: toNaira(d.from_entries) })),
    suspense: toNaira(suspense.balance),
    pendingTotal: toNaira(pending || 0),
    suspenseMatchesPending: Number(suspense.balance) === Number(pending || 0),
  };
}

async function settlePending() {
  const pending = await db('transactions').where({ status: 'PENDING' }).orderBy('created_at');
  const results = [];
  for (const tx of pending) {
    if (!tx.nibss_transaction_id) {
      results.push({ reference: tx.reference, amount: toNaira(tx.amount), outcome: 'NEEDS_REVIEW', reason: 'No NIBSS reference (NIBSS never answered). Compare balances below' });
      continue;
    }
    try {
      const result = await nibss.getTransaction(tx.nibss_transaction_id);
      const status = String(result?.status || '').toUpperCase();
      if (status === 'SUCCESS') {
        await transferService.completeTransfer(tx.id, { raw: result });
        results.push({ reference: tx.reference, amount: toNaira(tx.amount), outcome: 'COMPLETED' });
      } else if (status === 'FAILED') {
        await transferService.failTransfer(tx.id, { reason: 'Failed at NIBSS (reconciliation)', raw: result });
        results.push({ reference: tx.reference, amount: toNaira(tx.amount), outcome: 'REVERSED' });
      } else {
        results.push({ reference: tx.reference, amount: toNaira(tx.amount), outcome: 'STILL_PENDING', reason: `NIBSS status: ${status || 'unknown'}` });
      }
    } catch (err) {
      if (err.name !== 'NibssError') throw err;
      results.push({ reference: tx.reference, amount: toNaira(tx.amount), outcome: 'STILL_PENDING', reason: err.message });
    }
  }
  return results;
}

async function compareBalances() {
  const list = await nibss.listAccounts();
  const nibssAccounts = Array.isArray(list) ? list : list.accounts || [];
  const atNibss = new Map(nibssAccounts.map((a) => [String(a.accountNumber), a]));
  const ours = await db('accounts').orderBy('created_at');
  const ourNumbers = new Set(ours.map((a) => a.account_number));

  const accounts = [];
  for (const a of ours) {
    const n = atNibss.get(a.account_number);
    if (!n) {
      accounts.push({ accountNumber: a.account_number, accountName: a.account_name, ours: toNaira(a.ledger_balance), nibss: null, status: 'MISSING_AT_NIBSS' });
      continue;
    }
    const diff = toKobo(n.balance) - a.ledger_balance; // positive: NIBSS has more than we do
    const [{ unresolved }] = await db('transactions')
      .where({ source_account: a.account_number, status: 'PENDING' }).whereNull('nibss_transaction_id')
      .sum({ unresolved: 'amount' });
    const held = Number(unresolved || 0);

    let status = 'MATCH';
    let hint;
    if (diff !== 0 || held) {
      if (held && diff === held) { status = 'PENDING_NOT_AT_NIBSS'; hint = 'NIBSS never debited the pending transfer: safe to reverse it'; }
      else if (held && diff === 0) { status = 'PENDING_DONE_AT_NIBSS'; hint = 'NIBSS already debited the pending transfer: complete it'; }
      else if (diff > 0) { status = 'NIBSS_HIGHER'; hint = 'Possible missed inward credit (webhook not received)'; }
      else { status = 'NIBSS_LOWER'; hint = 'NIBSS has less than our ledger: investigate'; }
    }
    accounts.push({ accountNumber: a.account_number, accountName: a.account_name, ours: toNaira(a.ledger_balance), nibss: toNaira(toKobo(n.balance)), difference: toNaira(diff), status, hint });
  }

  const unknownAtNibss = nibssAccounts
    .filter((n) => !ourNumbers.has(String(n.accountNumber)))
    .map((n) => ({ accountNumber: n.accountNumber, accountName: n.accountName, balance: toNaira(toKobo(n.balance)) }));

  return { accounts, unknownAtNibss };
}

async function resolveByBalance(accounts) {
  const resolved = [];
  for (const a of accounts.filter((x) => x.status === 'PENDING_NOT_AT_NIBSS' || x.status === 'PENDING_DONE_AT_NIBSS')) {
    const unresolved = await db('transactions')
      .where({ source_account: a.accountNumber, status: 'PENDING' }).whereNull('nibss_transaction_id');
    if (unresolved.length !== 1) continue; // more than one candidate: a human must decide
    const [tx] = unresolved;
    if (a.status === 'PENDING_NOT_AT_NIBSS') {
      await transferService.failTransfer(tx.id, { reason: 'Not processed by NIBSS (reconciliation)' });
      resolved.push({ reference: tx.reference, amount: toNaira(tx.amount), outcome: 'REVERSED', evidence: `NIBSS balance exceeds ours by exactly N${toNaira(tx.amount)}` });
    } else {
      await transferService.completeTransfer(tx.id, {});
      resolved.push({ reference: tx.reference, amount: toNaira(tx.amount), outcome: 'COMPLETED', evidence: 'NIBSS balance already reflects the debit' });
    }
  }
  return resolved;
}

async function run({ resolve = false } = {}) {
  const startedAt = new Date().toISOString();
  const ledgerBefore = await checkLedger();
  let pending = await settlePending();
  let { accounts, unknownAtNibss } = await compareBalances();

  let resolved = [];
  if (resolve) {
    resolved = await resolveByBalance(accounts);
    if (resolved.length) {
      const done = new Set(resolved.map((r) => r.reference));
      pending = pending.map((p) => (done.has(p.reference) ? { ...p, ...resolved.find((r) => r.reference === p.reference), reason: undefined } : p));
      ({ accounts, unknownAtNibss } = await compareBalances()); // re-check after resolving
    }
  }
  const ledger = await checkLedger(); // again, after settlement

  const mismatches = accounts.filter((a) => a.status !== 'MATCH');
  const issues = mismatches.length
    + (ledger.balanced ? 0 : 1)
    + ledger.cachedBalanceDrift.length
    + (ledger.suspenseMatchesPending ? 0 : 1)
    + pending.filter((p) => p.outcome === 'NEEDS_REVIEW' || p.outcome === 'STILL_PENDING').length;

  const report = { startedAt, finishedAt: new Date().toISOString(), ledgerBefore, ledger, pending, resolved, accounts, unknownAtNibss, issues };

  await audit.log({
    actorType: 'SYSTEM', action: 'RECONCILIATION_RUN', entityType: 'reconciliation',
    metadata: { issues, resolve, resolved: resolved.length, accounts: accounts.length, mismatches: mismatches.length, settled: pending.filter((p) => ['COMPLETED', 'REVERSED'].includes(p.outcome)).length, unknownAtNibss: unknownAtNibss.length },
  });
  return report;
}

module.exports = { run, checkLedger };