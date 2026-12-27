const AppError = require('../utils/AppError');

/**
 * Validates req[source] against a Joi schema.
 * On success, replaces req.body with the cleaned value (trimmed, unknown fields removed).
 * For query/params the cleaned value is stored on req.validated[source].
 */
module.exports = (schema, source = 'body') => (req, res, next) => {
  const { value, error } = schema.validate(req[source] ?? {}, {
    abortEarly: false,   // report every problem at once, not just the first
    stripUnknown: true,  // silently drop fields we did not ask for
  });

  if (error) {
    const details = error.details.map((d) => ({
      field: d.path.join('.'),
      message: d.message.replace(/"/g, ''),
    }));
    return next(AppError.badRequest('Validation failed', details));
  }

  req.validated = { ...req.validated, [source]: value };
  if (source === 'body') req.body = value;
  next();
};