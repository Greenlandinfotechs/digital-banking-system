const { rateLimit } = require('express-rate-limit');
const AppError = require('../utils/AppError');

/** 10 attempts per 15 minutes per IP on login/register, to slow down password guessing. */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true, // only failed attempts count towards the limit
  skip: () => process.env.NODE_ENV === 'test',
  handler: (req, res, next) => next(AppError.tooManyRequests('Too many attempts, please try again in 15 minutes')),
});

module.exports = { authLimiter };