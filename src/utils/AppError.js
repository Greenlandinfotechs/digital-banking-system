/**
 * Operational error with an HTTP status code.
 * Throw this anywhere; the global error handler turns it into a clean JSON response.
 */
class AppError extends Error {
  constructor(message, statusCode = 400, code = 'BAD_REQUEST', details) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }

  static tooManyRequests(msg = 'Too many requests, please try again later') { return new AppError(msg, 429, 'TOO_MANY_REQUESTS'); }
  
  static badRequest(msg, details) { return new AppError(msg, 400, 'BAD_REQUEST', details); }
  static unauthorized(msg = 'Authentication required') { return new AppError(msg, 401, 'UNAUTHORIZED'); }
  static forbidden(msg = 'You are not allowed to perform this action') { return new AppError(msg, 403, 'FORBIDDEN'); }
  static notFound(msg = 'Resource not found') { return new AppError(msg, 404, 'NOT_FOUND'); }
  static conflict(msg) { return new AppError(msg, 409, 'CONFLICT'); }
  static upstream(msg = 'Upstream service error', details) { return new AppError(msg, 502, 'UPSTREAM_ERROR', details); }
}

module.exports = AppError;