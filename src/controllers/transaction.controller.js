const transactionService = require('../services/transaction.service');

exports.list = async (req, res) => {
  const data = await transactionService.getStatement(req.customer.id, req.validated.query);
  res.json({ success: true, data });
};

exports.status = async (req, res) => {
  const data = await transactionService.getStatus(req.customer.id, req.validated.params.reference);
  res.json({ success: true, data });
};