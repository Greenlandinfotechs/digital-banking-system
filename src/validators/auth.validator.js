const Joi = require('joi');

const name = (label) => Joi.string().trim().min(2).max(100)
  .pattern(/^[A-Za-z][A-Za-z' -]*$/)
  .messages({ 'string.pattern.base': `${label} may contain only letters, spaces, hyphens and apostrophes` });

// YYYY-MM-DD, a real calendar date, and the customer must be 18 or older
const dob = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required()
  .messages({ 'string.pattern.base': 'dob must be in YYYY-MM-DD format' })
  .custom((value, helpers) => {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      return helpers.message('dob is not a valid date');
    }
    const cutoff = new Date();
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 18);
    if (date > cutoff) return helpers.message('you must be at least 18 years old to open an account');
    return value;
  });

const register = Joi.object({
  firstName: name('firstName').required(),
  lastName: name('lastName').required(),
  email: Joi.string().trim().lowercase().email().max(255).required(),
  phone: Joi.string().trim().pattern(/^0[789][01]\d{8}$/).required()
    .messages({ 'string.pattern.base': 'phone must be a valid Nigerian mobile number, e.g. 08012345678' }),
  dob,
  // bcrypt only uses the first 72 bytes of a password, so cap it there
  password: Joi.string().min(8).max(72).required()
    .pattern(/[a-z]/, 'lowercase').pattern(/[A-Z]/, 'uppercase').pattern(/\d/, 'digit')
    .messages({ 'string.pattern.name': 'password must contain at least one {#name} character' }),
});

const login = Joi.object({
  email: Joi.string().trim().lowercase().email().required(),
  password: Joi.string().max(72).required(),
});

module.exports = { register, login };