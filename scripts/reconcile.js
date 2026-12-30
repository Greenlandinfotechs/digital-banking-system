/**
 * Runs reconciliation against NIBSS and prints a report.
 *   npm run reconcile                 report only
 *   npm run reconcile -- --resolve    also settle unambiguous stuck transfers (see the service)
 * Exit code 0 = everything reconciles, 1 = something needs attention (useful for a scheduled job).
 */
const db = require('../src/db/knex');
const reconciliation = require('../src/services/reconciliation.service');

const ok = (cond) => (cond ? 'OK ' : '!! ');

(async () => {
  try {
    console.log('Reconciling BLU Bank with NIBSS (first call may take a minute)...\n');
    const resolve = process.argv.includes('--resolve');
    const r = await reconciliation.run({ resolve });

    console.log('1. LEDGER INTEGRITY');
    console.log(`   ${ok(r.ledger.balanced)} Debits N${r.ledger.debits} = Credits N${r.ledger.credits}`);
    console.log(`   ${ok(!r.ledger.cachedBalanceDrift.length)} Cached balances match ledger entries${r.ledger.cachedBalanceDrift.length ? `: ${JSON.stringify(r.ledger.cachedBalanceDrift)}` : ''}`);
    console.log(`   ${ok(r.ledger.suspenseMatchesPending)} Suspense N${r.ledger.suspense} = pending transfers N${r.ledger.pendingTotal}`);

    console.log('\n2. PENDING TRANSFERS');
    if (!r.pending.length) console.log('   OK  None');
    r.pending.forEach((p) => console.log(`   ${['COMPLETED', 'REVERSED'].includes(p.outcome) ? 'OK ' : '!! '} ${p.reference}  N${p.amount}  ${p.outcome}${p.reason ? ` (${p.reason})` : ''}`));

    if (resolve) {
      console.log('\n   Resolved by balance evidence:');
      if (!r.resolved.length) console.log('   --  Nothing unambiguous to resolve');
      r.resolved.forEach((x) => console.log(`   OK  ${x.reference}  N${x.amount}  ${x.outcome} (${x.evidence})`));
    }

    console.log('\n3. BALANCES: OUR LEDGER vs NIBSS');
    console.table(r.accounts.map((a) => ({ account: a.accountNumber, name: a.accountName, ours: a.ours, nibss: a.nibss, diff: a.difference, status: a.status })));
    r.accounts.filter((a) => a.hint).forEach((a) => console.log(`   !!  ${a.accountNumber}: ${a.hint}`));

    console.log('\n4. ACCOUNTS AT NIBSS THAT ARE NOT OUR CUSTOMERS');
    if (!r.unknownAtNibss.length) console.log('   OK  None');
    r.unknownAtNibss.forEach((u) => console.log(`   --  ${u.accountNumber}  ${u.accountName}  N${u.balance}`));

    console.log(`\nRESULT: ${r.issues === 0 ? 'Fully reconciled' : `${r.issues} item(s) need attention`}`);
    await db.destroy();
    process.exit(r.issues === 0 ? 0 : 1);
  } catch (err) {
    console.error('Reconciliation failed:', err.message);
    await db.destroy();
    process.exit(2);
  }
})();