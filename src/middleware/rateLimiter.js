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

/** 5 failed KYC attempts per hour per customer, to stop people guessing other people's BVNs. */
const kycLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.customer.id, // per customer, not per IP (runs after authenticate)
  skip: () => process.env.NODE_ENV === 'test',
  handler: (req, res, next) => next(AppError.tooManyRequests('Too many verification attempts, please try again in an hour')),
});

/** 10 transfer attempts per minute per customer: slows down scripted abuse of a stolen session. */
const transferLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.customer.id,
  skip: () => process.env.NODE_ENV === 'test',
  handler: (req, res, next) => next(AppError.tooManyRequests('Too many transfers in a short time, please wait a minute')),
});

module.exports = { authLimiter, kycLimiter, transferLimiter };