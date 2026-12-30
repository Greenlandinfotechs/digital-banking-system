/**
 * Test helper: makes a REAL inter-bank style transfer at NIBSS into one of our customers,
 * sent from a test account that exists at NIBSS but is not our customer (e.g. "Probe Alpha").
 * Then prints the exact webhook body NIBSS would send, so you can deliver it to your local server.
 *
 *   npm run nibss:simulate-inward -- <toAccountNumber> <amountNaira>
 */
const config = require('../src/config');
const db = require('../src/db/knex');
const nibss = require('../src/services/nibss.client');

(async () => {
  const [to, amount = '250'] = process.argv.slice(2);
  if (!/^\d{10}$/.test(to || '')) {
    console.log('Usage: npm run nibss:simulate-inward -- <toAccountNumber> <amountNaira>');
    process.exit(1);
  }

  const list = await nibss.listAccounts();
  const nibssAccounts = Array.isArray(list) ? list : list.accounts || [];
  const ours = new Set((await db('accounts').select('account_number')).map((a) => a.account_number));
  const sender = nibssAccounts.find((a) => !ours.has(String(a.accountNumber)) && Number(a.balance) >= Number(amount));
  if (!sender) {
    console.log('No non-customer test account with enough balance at NIBSS. Run npm run nibss:probe first.');
    process.exit(1);
  }

  const result = await nibss.transfer({ from: sender.accountNumber, to, amount });
  const webhookBody = {
    event: 'INWARD_TRANSACTION',
    data: {
      reference: result.reference || result.transactionId,
      senderAccount: sender.accountNumber,
      receiverAccount: to,
      amount: Number(result.amount),
      status: result.status,
      receivedAt: new Date().toISOString(),
    },
  };

  console.log(`\nNIBSS moved N${result.amount} from ${sender.accountName} (${sender.accountNumber}) to ${to}: ${result.status}`);
  console.log(`\nWebhook URL : POST http://localhost:${config.port}/api/v1/webhooks/nibss/<WEBHOOK_SECRET from .env>`);
  console.log('Webhook body (paste into Postman):');
  console.log(JSON.stringify(webhookBody, null, 2));
  await db.destroy();
  process.exit(0);
})().catch(async (err) => {
  console.error('Simulation failed:', err.message);
  await db.destroy();
  process.exit(1);
});