const Joi = require('joi');

const date = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/)
  .messages({ 'string.pattern.base': '{#label} must be in YYYY-MM-DD format' });

const list = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  direction: Joi.string().uppercase().valid('DEBIT', 'CREDIT'),
  from: date,
  to: date,
});

const byReference = Joi.object({
  reference: Joi.string().trim().uppercase().pattern(/^[A-Z0-9-]{10,40}$/).required()
    .messages({ 'string.pattern.base': 'reference is not valid' }),
});

module.exports = { list, byReference };