const Joi = require('joi');

const accountNumber = Joi.string().trim().pattern(/^\d{10}$/).required()
  .messages({ 'string.pattern.base': 'account number must be exactly 10 digits' });

const nameEnquiry = Joi.object({ accountNumber });

const create = Joi.object({
  destinationAccount: accountNumber,
  // Naira, up to 2 decimal places (kobo). Accepts 1500, 1500.5 or "1500.50"
  amount: Joi.number().min(1).max(5000000).required()
    .custom((value, helpers) => {
      if (Math.abs(Math.round(value * 100) - value * 100) > 1e-6) {
        return helpers.message('amount can have at most 2 decimal places');
      }
      return value;
    })
    .messages({ 'number.min': 'the minimum transfer is N1', 'number.max': 'the maximum per transfer is N5,000,000' }),
  narration: Joi.string().trim().max(100).allow('').default(''),
});

module.exports = { nameEnquiry, create };