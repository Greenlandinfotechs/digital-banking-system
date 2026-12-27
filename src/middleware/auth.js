const jwt = require('jsonwebtoken');

const db = require('../db/knex');
const config = require('../config');
const AppError = require('../utils/AppError');

/**
 * Protects a route. Expects:  Authorization: Bearer <token>
 * On success sets req.customer = { id, cif_number, kyc_status }.
 * Every protected route reads the customer from HERE, never from the request body.
 */
module.exports = async (req, res, next) => {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw AppError.unauthorized('Missing or malformed Authorization header');

  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'], issuer: config.jwt.issuer });
  } catch (err) {
    throw AppError.unauthorized(err.name === 'TokenExpiredError'
      ? 'Your session has expired, please log in again'
      : 'Invalid token');
  }

  const customer = await db('customers').where({ id: payload.sub }).first('id', 'cif_number', 'kyc_status');
  if (!customer) throw AppError.unauthorized('Account no longer exists');

  req.customer = customer;
  next();
};