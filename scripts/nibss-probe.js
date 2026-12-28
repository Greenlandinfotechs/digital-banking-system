/**
 * NIBSS contract probe: prints the RAW responses of the account and transfer endpoints,
 * so we build against what the live API really returns, not what the PDF says.
 *
 * Side effects (sandbox only): enrols 2 made-up BVNs and opens 2 test accounts
 * ("Probe Alpha", "Probe Beta") under your bank, then moves N100 between them.
 * Run once:  npm run nibss:probe
 */
const axios = require('axios');
const config = require('../src/config');
const nibss = require('../src/services/nibss.client');

const random11 = () => String(Math.floor(1e10 + Math.random() * 9e10));

// Raw call (bypasses the client's unwrap) so we see the exact JSON NIBSS sends
async function call(label, method, url, data) {
  const token = await nibss.getToken();
  let status; let body;
  try {
    const res = await axios({
      method, url: config.nibss.baseUrl + url, data,
      timeout: config.nibss.timeoutMs, headers: { Authorization: `Bearer ${token}` },
    });
    ({ status } = res); body = res.data;
  } catch (err) {
    status = err.response?.status ?? err.code; body = err.response?.data ?? err.message;
  }
  console.log(`\n=== ${label}\n${method.toUpperCase()} ${url}${data ? `  body: ${JSON.stringify(data)}` : ''}\n-> HTTP ${status}`);
  console.log(JSON.stringify(body, null, 2));
  return typeof status === 'number' && status < 300 ? body : null;
}

// Find a key anywhere in a nested object (we do not know the envelope yet)
function findKey(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (key in obj) return obj[key];
  for (const value of Object.values(obj)) {
    const found = findKey(value, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

(async () => {
  console.log(`Probing ${config.nibss.baseUrl} as bank ${config.nibss.bankCode} (first call may take a minute)...`);
  const people = [
    { firstName: 'Probe', lastName: 'Alpha', dob: '1990-01-01', phone: '08000000001' },
    { firstName: 'Probe', lastName: 'Beta', dob: '1991-02-02', phone: '08000000002' },
  ];

  const accounts = [];
  for (const person of people) {
    const bvn = random11();
    await call('Enrol test BVN', 'post', '/api/insertBvn', { bvn, ...person });
    let created = await call('Create account (kycType "BVN")', 'post', '/api/account/create', { kycType: 'BVN', kycID: bvn, dob: person.dob });
    if (!created) {
      created = await call('Create account (kycType "bvn")', 'post', '/api/account/create', { kycType: 'bvn', kycID: bvn, dob: person.dob });
    }
    accounts.push({ bvn, dob: person.dob, number: findKey(created, 'accountNumber') });
  }

  const [a, b] = accounts;
  if (!a.number || !b.number) {
    console.log('\nCould not find an accountNumber in the create responses above. Paste this output to Claude.');
    process.exit(1);
  }

  await call('Second account with the same BVN (should be rejected)', 'post', '/api/account/create', { kycType: 'BVN', kycID: a.bvn, dob: a.dob });
  await call('Name enquiry (own bank)', 'get', `/api/account/name-enquiry/${b.number}`);
  await call('Name enquiry (unknown account)', 'get', `/api/account/name-enquiry/${config.nibss.bankCode}9999999`);
  await call('Balance before', 'get', `/api/account/balance/${a.number}`);

  const transfer = await call('Transfer N100', 'post', '/api/transfer', { from: a.number, to: b.number, amount: '100' });
  const txId = findKey(transfer, 'transactionId') || findKey(transfer, 'reference');
  if (txId) await call('Transaction status (TSQ)', 'get', `/api/transaction/${txId}`);
  await call('Transaction status (unknown id)', 'get', '/api/transaction/TX0000000000000');

  await call('Transfer with kobo (N1.50)', 'post', '/api/transfer', { from: a.number, to: b.number, amount: '1.50' });
  await call('Transfer more than the balance', 'post', '/api/transfer', { from: a.number, to: b.number, amount: '999999' });
  await call('Balance after', 'get', `/api/account/balance/${a.number}`);
  await call('All accounts under this bank', 'get', '/api/accounts');

  console.log('\nProbe finished. Copy everything above and paste it to Claude.');
  process.exit(0);
})().catch((err) => { console.error('Probe crashed:', err.message); process.exit(1); });