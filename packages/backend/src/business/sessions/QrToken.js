import { ScanCode } from '@attendly/shared';

/**
 * Domain class for the concept QrToken: the random value shown as a QR code.
 * Its state (valid / expired) is not stored: it is computed from the time.
 */
export class QrToken {
  /**
   * @param {object} data
   * @param {string} [data.id] empty until the token is saved
   * @param {string} data.sessionId
   * @param {string} data.value
   * @param {Date} data.createdAt
   * @param {number} data.lifetime in seconds
   * @param {boolean} [data.pair] the session needs two codes in a row (not stored with the token)
   */
  constructor({ id, sessionId, value, createdAt, lifetime, pair = false }) {
    this.id = id;
    this.sessionId = sessionId;
    this.value = value;
    this.createdAt = createdAt;
    this.lifetime = lifetime;
    this.pair = pair;
    Object.freeze(this);
  }

  /** Builds a QrToken from a plain database record (TokenRecord). */
  static fromRecord(row, { pair = false } = {}) {
    return new QrToken({ ...row, pair });
  }

  /** @returns {string} what the QR code of this token contains */
  qrText() {
    return ScanCode.toQr(this.value, this.pair);
  }

  /** @returns {Date} createdAt + lifetime */
  expiresAt() {
    return new Date(this.createdAt.getTime() + this.lifetime * 1000);
  }

  /**
   * Post: true only if now ≤ createdAt + (lifetime + graceSeconds) s. The object does not change.
   * @param {Date} now
   * @param {number} graceSeconds extra seconds after expiry (pre: ≥ 0)
   */
  isValidAt(now, graceSeconds) {
    if (!(graceSeconds >= 0)) throw new RangeError('graceSeconds must be ≥ 0');
    return now.getTime() <= this.expiresAt().getTime() + graceSeconds * 1000;
  }
}
