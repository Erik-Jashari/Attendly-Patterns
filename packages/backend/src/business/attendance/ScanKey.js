import { createHash, createPublicKey, verify } from 'node:crypto';

/**
 * The public half of a phone's signing key (ECDSA P-256). The private half was created in the
 * browser as non-exportable and never leaves it, so a valid signature means "this browser sent it".
 */
export class ScanKey {
  #key;

  /** Use ScanKey.parse. @param {import('node:crypto').KeyObject} key */
  constructor(key) {
    this.#key = key;
  }

  /**
   * @param {string | null} publicKey SPKI (DER) as base64url
   * @returns {ScanKey | null} null if it is missing or not a P-256 public key
   */
  static parse(publicKey) {
    if (!publicKey) return null;
    try {
      const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
      return key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? new ScanKey(key) : null;
    } catch {
      return null;
    }
  }

  /** Identifies the phone (Device.deviceHash): SHA-256 of the re-encoded key, not of the text received. */
  get fingerprint() {
    return createHash('sha256').update(this.#key.export({ format: 'der', type: 'spki' })).digest('hex');
  }

  /**
   * @param {string} payload the signed text (scanPayload of @attendly/shared)
   * @param {string | null} signature 64 bytes (r || s, the WebCrypto format) as base64url
   */
  verify(payload, signature) {
    if (!signature) return false;
    return verify(
      'sha256',
      Buffer.from(payload),
      { key: this.#key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );
  }
}
