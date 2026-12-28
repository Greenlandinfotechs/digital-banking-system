const kycService = require('../services/kyc.service');

const ctx = (req) => ({ ip: req.ip, userAgent: (req.get('user-agent') || '').slice(0, 255) });

exports.verify = async (req, res) => {
  const customer = await kycService.verify(req.customer.id, req.body, ctx(req));
  res.json({
    success: true,
    message: `${customer.kycType} verified successfully`,
    data: { customer, nextStep: 'Open your account: POST /api/v1/accounts' },
  });
};