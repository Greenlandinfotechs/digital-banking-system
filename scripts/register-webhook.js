/**
 * Registers our public webhook URL with NIBSS (one URL per bank; registering again replaces it).
 *   npm run nibss:register-webhook -- https://your-app.onrender.com
 */
const config = require('../src/config');
const nibss = require('../src/services/nibss.client');

(async () => {
  const base = (process.argv[2] || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/.test(base)) {
    console.log('Usage: npm run nibss:register-webhook -- https://your-public-api-url');
    process.exit(1);
  }
  const url = `${base}/api/v1/webhooks/nibss/${config.webhookSecret}`;
  const result = await nibss.registerWebhook(url);
  console.log('Registered with NIBSS:', JSON.stringify({ ...result, url: `${base}/api/v1/webhooks/nibss/****` }));
  process.exit(0);
})().catch((err) => {
  console.error('Registration failed:', err.message);
  process.exit(1);
});