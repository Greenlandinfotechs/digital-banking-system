/**
 * Checks the connection to NibssByPhoenix using the credentials in .env.
 * Run with:  npm run nibss:check
 */
const jwt = require('jsonwebtoken');
const config = require('../src/config');
const nibss = require('../src/services/nibss.client');

(async () => {
  try {
    console.log(`Connecting to ${config.nibss.baseUrl} (the first call can take up to a minute if the server is asleep)...`);
    const token = await nibss.getToken();
    const claims = jwt.decode(token) || {};

    console.log('\nAuthenticated with NIBSS');
    console.log(`  Bank name : ${claims.bankName}`);
    console.log(`  Bank code : ${claims.bankCode}`);
    console.log(`  Token expires: ${new Date(claims.exp * 1000).toLocaleString()}`);

    if (claims.bankCode !== config.nibss.bankCode) {
      console.warn(`\nWARNING: NIBSS_BANK_CODE in .env is "${config.nibss.bankCode}" but NIBSS says "${claims.bankCode}". Fix .env.`);
    }

    const result = await nibss.listAccounts();
    const accounts = Array.isArray(result) ? result : result.accounts || [];
    console.log(`  Accounts at NIBSS under this bank: ${accounts.length}`);
    process.exit(0);
  } catch (err) {
    console.error(`\nNIBSS check failed: ${err.message}${err.nibssStatus ? ` (HTTP ${err.nibssStatus})` : ''}`);
    process.exit(1);
  }
})();