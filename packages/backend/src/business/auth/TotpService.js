import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { generateSecret, generateURI, verifySync } from 'otplib';

/**
 * Time-based one-time codes (TOTP, RFC 6238) of authenticator apps (Google Authenticator,
 * Microsoft Authenticator, ...), and the encryption of their secrets in the database.
 *
 * Codes have 6 digits and change every 30 s. One step of clock drift either way is accepted.
 * verify() returns the time step of the code, so the caller can refuse the same code twice.
 * Secrets are stored encrypted (AES-256-GCM), so a copy of the database alone does not reveal them.
 */
export class TotpService {
  static ISSUER = 'Attendly UBT';
  static PERIOD_SECONDS = 30;
  /** Accept the previous and the next code too (phone clocks drift a little). */
  static TOLERANCE_SECONDS = 30;
  static #CODE = /^\d{6}$/;

  #key;
  #now;

  /**
   * @param {string} keyMaterial MFA_ENCRYPTION_KEY, or JWT_SECRET when it is not set
   * @param {() => Date} [now] clock, replaceable in tests
   */
  constructor(keyMaterial, now = () => new Date()) {
    if (typeof keyMaterial !== 'string' || keyMaterial.length === 0) throw new Error('TotpService needs a key.');
    this.#key = Buffer.from(hkdfSync('sha256', keyMaterial, 'attendly', 'totp-secret-v1', 32));
    this.#now = now;
  }

  /** @returns {string} a new random secret (Base32, 160 bits) */
  createSecret() {
    return generateSecret();
  }

  /**
   * The otpauth:// link an authenticator app reads from the QR code.
   * @param {string} label usually the user's email
   * @param {string} secret
   */
  uri(label, secret) {
    return generateURI({ issuer: TotpService.ISSUER, label, secret, period: TotpService.PERIOD_SECONDS });
  }

  /**
   * @param {string} code what the user typed (spaces are ignored)
   * @param {string} secret the plain secret
   * @param {number | null} [lastStep] the step of the last accepted code: it and older ones are refused
   * @returns {number | null} the time step of the code, or null if it is wrong, expired or already used
   */
  verify(code, secret, lastStep = null) {
    const token = String(code ?? '').replace(/\s+/g, '');
    if (!TotpService.#CODE.test(token) || !secret) return null;
    const result = verifySync({
      secret,
      token,
      period: TotpService.PERIOD_SECONDS,
      epoch: Math.floor(this.#now().getTime() / 1000),
      epochTolerance: TotpService.TOLERANCE_SECONDS,
      ...(Number.isInteger(lastStep) ? { afterTimeStep: lastStep } : {}),
    });
    return result.valid ? result.timeStep : null;
  }

  /** @param {string} secret @returns {string} "v1.<iv>.<tag>.<ciphertext>", all base64url */
  seal(secret) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return ['v1', iv, cipher.getAuthTag(), data].map((part) => (typeof part === 'string' ? part : part.toString('base64url'))).join('.');
  }

  /** @param {string} sealed @returns {string | null} the plain secret, or null if it cannot be opened (other key) */
  open(sealed) {
    try {
      const [version, iv, tag, data] = String(sealed).split('.');
      if (version !== 'v1') return null;
      const decipher = createDecipheriv('aes-256-gcm', this.#key, Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
