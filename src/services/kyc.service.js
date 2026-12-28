/**
 * KYC onboarding: a customer proves their identity with a BVN or NIN before an account can be opened.
 *
 * Flow
 *  1. Block if already verified, or if this BVN/NIN is linked to another customer
 *  2. Ask NIBSS to validate it. If NIBSS has no record, enrol it first (insertBvn / insertNin), then validate
 *  3. Compare the name and date of birth NIBSS returns with what the customer registered with
 *  4. Store the ID encrypted + hashed, mark the customer VERIFIED, write an audit log
 */
const db = require('../db/knex');
const nibss = require('./nibss.client');
const audit = require('./audit.service');
const { toPublicCustomer } = require('./auth.service');
const { encrypt, lookupHash } = require('../utils/crypto');
const AppError = require('../utils/AppError');

const normalise = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

const NIBSS_OPS = {
  BVN: {
    validate: (id) => nibss.validateBvn(id),
    enrol: (id, c) => nibss.insertBvn({ bvn: id, firstName: c.first_name, lastName: c.last_name, dob: c.dob, phone: c.phone }),
  },
  NIN: {
    validate: (id) => nibss.validateNin(id),
    enrol: (id, c) => nibss.insertNin({ nin: id, firstName: c.first_name, lastName: c.last_name, dob: c.dob }),
  },
};

const isNotFound = (err) => err.name === 'NibssError' && [400, 404].includes(err.nibssStatus);
const isDuplicate = (err) => err.name === 'NibssError' && err.nibssStatus === 409;

/** Returns the NIBSS identity record, enrolling it first if NIBSS does not have it yet. */
async function fetchOrEnrolIdentity(kycType, kycId, customer) {
  const ops = NIBSS_OPS[kycType];
  try {
    return await ops.validate(kycId);
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }

  try {
    await ops.enrol(kycId, customer);
  } catch (err) {
    if (!isDuplicate(err)) {
      if (err.nibssStatus && err.nibssStatus < 500) throw AppError.badRequest(`NIBSS rejected the ${kycType}: ${err.message}`);
      throw err;
    }
  }
  return ops.validate(kycId);
}

function detailsMatch(record, customer) {
  return normalise(record.firstName) === normalise(customer.first_name)
    && normalise(record.lastName) === normalise(customer.last_name)
    && String(record.dob).slice(0, 10) === customer.dob;
}

async function verify(customerId, { kycType, kycId }, ctx) {
  const customer = await db('customers').where({ id: customerId }).first();
  if (!customer) throw AppError.notFound('Customer not found');
  if (customer.kyc_status === 'VERIFIED') throw AppError.conflict('KYC has already been completed for this customer');

  const hash = lookupHash(kycId);
  const usedBy = await db('customers').where({ kyc_id_hash: hash }).whereNot({ id: customerId }).first('id');
  if (usedBy) throw AppError.conflict(`This ${kycType} is already linked to another customer`);

  const last4 = kycId.slice(-4);
  const record = await fetchOrEnrolIdentity(kycType, kycId, customer);

  if (!record || record.valid === false || !detailsMatch(record, customer)) {
    await db('customers').where({ id: customerId }).update({ kyc_status: 'FAILED', updated_at: db.fn.now() });
    await audit.log({
      actorType: 'CUSTOMER', actorId: customerId, action: 'KYC_FAILED', entityType: 'customer', entityId: customerId,
      metadata: { kycType, last4, reason: 'details_mismatch' }, ...ctx,
    });
    // Deliberately vague: never reveal which field of someone's BVN record differed
    throw AppError.badRequest(`Your name or date of birth does not match the ${kycType} record`);
  }

  const [updated] = await db('customers')
    .where({ id: customerId })
    .update({
      kyc_type: kycType,
      kyc_id_encrypted: encrypt(kycId),
      kyc_id_hash: hash,
      kyc_id_last4: last4,
      kyc_status: 'VERIFIED',
      kyc_verified_at: db.fn.now(),
      updated_at: db.fn.now(),
    })
    .returning('*');

  await audit.log({
    actorType: 'CUSTOMER', actorId: customerId, action: 'KYC_VERIFIED', entityType: 'customer', entityId: customerId,
    metadata: { kycType, last4 }, ...ctx,
  });

  return toPublicCustomer(updated);
}

module.exports = { verify };