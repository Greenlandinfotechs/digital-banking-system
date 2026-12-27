const authService = require('../services/auth.service');

// Request context recorded in the audit log
const ctx = (req) => ({ ip: req.ip, userAgent: (req.get('user-agent') || '').slice(0, 255) });

exports.register = async (req, res) => {
  const data = await authService.register(req.body, ctx(req));
  res.status(201).json({ success: true, message: 'Registration successful', data });
};

exports.login = async (req, res) => {
  const data = await authService.login(req.body, ctx(req));
  res.json({ success: true, message: 'Login successful', data });
};

exports.me = async (req, res) => {
  const customer = await authService.getProfile(req.customer.id);
  const nextStep = customer.kycStatus === 'VERIFIED' ? null : 'Complete BVN or NIN verification to open an account';
  res.json({ success: true, data: { customer, nextStep } });
};