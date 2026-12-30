const crypto = require('crypto');

const config = require('../config');
const webhookService = require('../services/webhook.service');
const AppError = require('../utils/AppError');

// Constant-time comparison, so the secret cannot be guessed one character at a time by timing
function secretMatches(given) {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(config.webhookSecret).digest();
  return crypto.timingSafeEqual(a, b);
}

exports.nibssInward = async (req, res) => {
  if (!secretMatches(req.params.secret)) throw AppError.unauthorized('Invalid webhook URL');

  const result = await webhookService.processInward(req.body);

  // 2xx tells NIBSS "delivered". DEFERRED answers 503 so the failure is visible in NIBSS's logs;
  // reconciliation will still catch the credit.
  res.status(result.outcome === 'DEFERRED' ? 503 : 200).json({ success: result.outcome !== 'DEFERRED', data: result });
};