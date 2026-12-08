// @ts-check

export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code machine-readable code, e.g. VALIDATION_FAILED
   * @param {string} message safe, user-facing message
   * @param {unknown} [details]
   */
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  unauthenticated: (msg = 'Sign in to continue.') => new ApiError(401, 'UNAUTHENTICATED', msg),
  tokenExpired: () => new ApiError(401, 'TOKEN_EXPIRED', 'Your session has expired.'),
  forbidden: (msg = 'You do not have permission to do this.') => new ApiError(403, 'FORBIDDEN', msg),
  notFound: (msg = 'Not found.') => new ApiError(404, 'NOT_FOUND', msg),
  conflict: (msg, code = 'CONFLICT') => new ApiError(409, code, msg),
  validation: (details, msg = 'Some fields are invalid.') =>
    new ApiError(422, 'VALIDATION_FAILED', msg, details),
  badRequest: (msg, code = 'BAD_REQUEST') => new ApiError(400, code, msg),
};
