const config = require('../config');

// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
  let status = err.statusCode || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'Something went wrong';

  // Malformed JSON body sent by the client
  if (err.type === 'entity.parse.failed') {
    status = 400; code = 'INVALID_JSON'; message = 'Request body is not valid JSON';
  }

  // Never leak internals for unexpected errors
  if (status >= 500 && !err.isOperational) {
    console.error('[unhandled]', err);
    message = 'Internal server error';
    code = 'INTERNAL_ERROR';
  }

  const body = { success: false, error: { code, message } };
  if (err.details) body.error.details = err.details;
  if (!config.isProduction && status >= 500 && !err.isOperational) body.error.stack = err.stack;

  res.status(status).json(body);
};