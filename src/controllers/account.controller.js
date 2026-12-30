const accountService = require('../services/account.service');

const ctx = (req) => ({ ip: req.ip, userAgent: (req.get('user-agent') || '').slice(0, 255) });

exports.open = async (req, res) => {
  const account = await accountService.openAccount(req.customer.id, ctx(req));
  res.status(201).json({ success: true, message: 'Account opened successfully', data: { account } });
};

exports.me = async (req, res) => {
  const account = await accountService.getMyAccount(req.customer.id);
  res.json({ success: true, data: { account } });
};

exports.balance = async (req, res) => {
  const balance = await accountService.getBalance(req.customer.id);
  res.json({ success: true, data: { balance } });
};