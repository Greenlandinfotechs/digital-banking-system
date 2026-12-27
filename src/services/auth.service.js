const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const db = require('../db/knex');
const config = require('../config');
const AppError = require('../utils/AppError');
const audit = require('./audit.service');

// Used when the email does not exist, so a failed login takes the same time
// whether or not the account exists (prevents discovering emails by timing).
const DUMMY_HASH = bcrypt.hashSync('timing-attack-protection', config.bcryptRounds);

/** The only customer fields ever sent to the client. Never password_hash or the raw BVN/NIN. */
function toPublicCustomer(c) {
  return {
    id: c.id,
    cifNumber: c.cif_number,
    firstName: c.first_name,
    lastName: c.last_name,
    email: c.email,
    phone: c.phone,
    dob: c.dob,
    kycStatus: c.kyc_status,
    kycType: c.kyc_type,
    kycId: c.kyc_id_last4 ? `*******${c.kyc_id_last4}` : null,
    createdAt: c.created_at,
  };
}

function signToken(customer) {
  return jwt.sign(
    { sub: customer.id, cif: customer.cif_number },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn, issuer: config.jwt.issuer, algorithm: 'HS256' },
  );
}

async function register(data, ctx) {
  const existing = await db('customers')
    .whereRaw('lower(email) = ?', [data.email])
    .orWhere('phone', data.phone)
    .first('email', 'phone');

  if (existing) {
    throw AppError.conflict(existing.email.toLowerCase() === data.email
      ? 'An account with this email already exists'
      : 'An account with this phone number already exists');
  }

  const passwordHash = await bcrypt.hash(data.password, config.bcryptRounds);

  const [customer] = await db('customers')
    .insert({
      first_name: data.firstName,
      last_name: data.lastName,
      email: data.email,
      phone: data.phone,
      dob: data.dob,
      password_hash: passwordHash,
    })
    .returning('*');

  await audit.log({
    actorType: 'CUSTOMER', actorId: customer.id, action: 'CUSTOMER_REGISTERED',
    entityType: 'customer', entityId: customer.id, ...ctx,
  });

  return { customer: toPublicCustomer(customer), token: signToken(customer) };
}

async function login({ email, password }, ctx) {
  const customer = await db('customers').whereRaw('lower(email) = ?', [email]).first();
  const passwordOk = await bcrypt.compare(password, customer ? customer.password_hash : DUMMY_HASH);

  if (!customer || !passwordOk) {
    await audit.log({
      actorType: 'CUSTOMER', actorId: customer?.id ?? null, action: 'LOGIN_FAILED',
      metadata: { email }, ...ctx,
    });
    throw AppError.unauthorized('Invalid email or password'); // same message either way
  }

  await audit.log({ actorType: 'CUSTOMER', actorId: customer.id, action: 'LOGIN_SUCCESS', ...ctx });

  return { customer: toPublicCustomer(customer), token: signToken(customer) };
}

async function getProfile(customerId) {
  const customer = await db('customers').where({ id: customerId }).first();
  if (!customer) throw AppError.notFound('Customer not found');
  return toPublicCustomer(customer);
}

module.exports = { register, login, getProfile, toPublicCustomer };