import { DomainError } from '../../common/errors/domain-errors.js';

/**
 * Thrown by validateToken() when a scanned token is empty, unknown, expired, or its session
 * is not OPEN. All those cases throw the same error, so a forged token reveals nothing.
 * The one exception is a valid code after the scan window closed: its `reason` is SCAN_CLOSED, so
 * the student is not told to "scan again". The attendance module recognises the error by its name
 * ('InvalidTokenError').
 */
export class InvalidTokenError extends DomainError {
  static CODE = 'INVALID_TOKEN';

  constructor(message = 'Kodi QR nuk vlen.', reason = 'INVALID_TOKEN') {
    super(message, InvalidTokenError.CODE);
    this.reason = reason;
  }
}
