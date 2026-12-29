const transferService = require('../services/transfer.service');
const AppError = require('../utils/AppError');

const ctx = (req) => ({ ip: req.ip, userAgent: (req.get('user-agent') || '').slice(0, 255) });

const OUTCOME = {
  SUCCESS: { status: 201, message: 'Transfer successful' },
  PENDING: { status: 202, message: 'Transfer is being processed. Check its status shortly' },
  FAILED: { status: 422, message: 'Transfer failed. Your account has not been debited' },
};

exports.nameEnquiry = async (req, res) => {
  const data = await transferService.nameEnquiry(req.validated.params.accountNumber);
  res.json({ success: true, data });
};

exports.create = async (req, res) => {
  const idempotencyKey = req.get('Idempotency-Key');
  if (idempotencyKey && !/^[A-Za-z0-9_-]{8,100}$/.test(idempotencyKey)) {
    throw AppError.badRequest('Idempotency-Key must be 8-100 letters, digits, - or _');
  }

  const { tx, replayed } = await transferService.transfer(req.customer.id, req.body, idempotencyKey, ctx(req));
  const outcome = OUTCOME[tx.status];

  res.status(replayed ? 200 : outcome.status).json({
    success: tx.status !== 'FAILED',
    message: replayed ? `Duplicate request: returning the original transfer (${tx.status})` : outcome.message,
    data: {
      transfer: transferService.toPublicTransfer(tx),
      availableBalance: await transferService.availableBalance(req.customer.id),
    },
  });
};