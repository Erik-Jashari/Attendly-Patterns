import { DomainError, DomainErrorCode } from '../errors/domain-errors.js';

/** HTTP status for each DomainError code. Any other code (e.g. INVALID_TOKEN) becomes 400. */
const DOMAIN_ERROR_STATUS = Object.freeze({
  [DomainErrorCode.NOT_FOUND]: 404,
  [DomainErrorCode.UNAUTHENTICATED]: 401,
  [DomainErrorCode.FORBIDDEN]: 403,
  ACCOUNT_LOCKED: 423, // auth: too many wrong passwords (AccountLockedError)
  [DomainErrorCode.INVALID_STATE]: 409,
  [DomainErrorCode.INVALID_INPUT]: 400,
  SCAN_REJECTED: 400, // attendance: a ScanRule refused the scan (ScanRejectedError, with a `reason`)
});

/** Errors of the HTTP layer itself (missing login, bad request body). Business never throws these. */
export class HttpError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = 'Nuk keni leje për këtë veprim.') {
    super(403, message);
    this.name = 'ForbiddenError';
  }
}

/** @type {import('express').ErrorRequestHandler} */
export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, reason: err.reason });
    return;
  }
  if (err instanceof DomainError) {
    // `reason` is set by some errors (e.g. the ScanRejectReason of a refused scan); undefined is left out.
    res.status(DOMAIN_ERROR_STATUS[err.code] ?? 400).json({ error: err.message, code: err.code, reason: err.reason });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
}
