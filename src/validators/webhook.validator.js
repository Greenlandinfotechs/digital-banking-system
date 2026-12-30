const Joi = require('joi');

const account = Joi.string().trim().pattern(/^\d{10}$/).required();

// Body NIBSS sends (from the live Swagger docs):
// { event: "INWARD_TRANSACTION", data: { reference, senderAccount, receiverAccount, amount, status, receivedAt } }
const inward = Joi.object({
  event: Joi.string().valid('INWARD_TRANSACTION').required(),
  data: Joi.object({
    reference: Joi.string().trim().max(50).required(),
    senderAccount: account,
    receiverAccount: account,
    amount: Joi.number().positive().required(),
    status: Joi.string().required(),
    receivedAt: Joi.string().allow(null, ''),
  }).required(),
});

module.exports = { inward };