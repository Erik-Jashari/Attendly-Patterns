import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { InvalidInputError } from '../../common/errors/domain-errors.js';
import { QrToken } from './QrToken.js';

/**
 * Factory (design pattern): the only place that knows how a QR token is made
 * (random generator, signature, lifetime). It does not save the token.
 *
 * A token value is `<random>.<signature>`: 128 random bits and the first 128 bits of
 * HMAC-SHA256(secret, random), both base64url (22 + 1 + 22 = 45 characters). The signature
 * lets SessionsService reject a made-up or mistyped value with no database query at all,
 * so guessing tokens cannot even put load on the database. Only the server knows the secret.
 */
export class QrTokenFactory {
  /** How long a token is shown when the session has no security setting for it, in seconds. */
  static LIFETIME_SECONDS = 30;

  /** Random bytes per token, and bytes of the signature kept: 16 bytes = 128 bits each. */
  static #PART_BYTES = 16;
  static #FORMAT = /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/;

  #secret;
  #now;

  /**
   * @param {string} secret HMAC key (QR_SIGNING_SECRET); at least 16 characters
   * @param {() => Date} [now] clock, replaceable in tests
   */
  constructor(secret, now = () => new Date()) {
    if (typeof secret !== 'string' || secret.length < 16) {
      throw new Error('QrTokenFactory needs a signing secret of at least 16 characters.');
    }
    this.#secret = secret;
    this.#now = now;
  }

  /**
   * Post: a new, unsaved QrToken with a signed value, createdAt = now and the given lifetime.
   * @param {string} sessionId (pre: not empty)
   * @param {number} [lifetime] seconds; the session's security setting
   * @returns {QrToken}
   */
  create(sessionId, lifetime = QrTokenFactory.LIFETIME_SECONDS) {
    if (!sessionId) throw new InvalidInputError('Mungon seanca e tokenit.');
    const random = randomBytes(QrTokenFactory.#PART_BYTES).toString('base64url');
    return new QrToken({
      sessionId,
      value: `${random}.${this.#sign(random)}`,
      createdAt: this.#now(),
      lifetime,
    });
  }

  /**
   * True only if the value has the right format and a signature made with this secret.
   * Says nothing about expiry or the session: that needs the database.
   * @param {unknown} value
   */
  isAuthentic(value) {
    if (typeof value !== 'string' || !QrTokenFactory.#FORMAT.test(value)) return false;
    const [random, signature] = value.split('.');
    // Constant-time comparison, so the response time does not leak how much of a guess was right.
    return timingSafeEqual(Buffer.from(signature), Buffer.from(this.#sign(random)));
  }

  #sign(random) {
    return createHmac('sha256', this.#secret)
      .update(random)
      .digest()
      .subarray(0, QrTokenFactory.#PART_BYTES)
      .toString('base64url');
  }
}
