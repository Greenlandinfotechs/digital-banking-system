const Joi = require('joi');

const verify = Joi.object({
  kycType: Joi.string().trim().uppercase().valid('BVN', 'NIN').required()
    .messages({ 'any.only': 'kycType must be either BVN or NIN' }),
  kycId: Joi.string().trim().pattern(/^\d{11}$/).required()
    .messages({ 'string.pattern.base': 'kycId must be exactly 11 digits' }),
});

module.exports = { verify };