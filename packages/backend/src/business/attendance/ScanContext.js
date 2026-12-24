/**
 * @typedef {object} ScanLocation where the phone was, from the browser's geolocation
 * @property {number} latitude
 * @property {number} longitude
 * @property {number} accuracy meters (radius of the phone's uncertainty)
 */

/** Value object with the data of one scan, handed to every ScanRule. */
export class ScanContext {
  /**
   * @param {object} data
   * @param {string} data.studentId the logged-in student (never from the request body)
   * @param {import('../sessions/ClassSession.js').ClassSession} data.session with its room
   *   (position + radius) and lateAfterMinutes
   * @param {Date} data.scannedAt
   * @param {ScanLocation | null} [data.location] null when the student did not share it
   * @param {string | null} [data.deviceHash] fingerprint of the phone's public key (see SignatureRule)
   * @param {string | null} [data.publicKey] the phone's key, as sent
   * @param {string | null} [data.signature] as sent
   * @param {string | null} [data.challenge] the server's one-time value, as sent back (see ChallengeRule)
   * @param {string | null} [data.verification] one-time proof of the passkey check (see UserVerificationRule)
   * @param {string} [data.payload] the text the signature must cover
   * @param {string | null} [data.ip]
   * @param {boolean} [data.secondCheck] the session's second check is running
   * @param {boolean} [data.checkOut] a marked student scans on the way out
   */
  constructor({
    studentId,
    session,
    scannedAt,
    location = null,
    deviceHash = null,
    publicKey = null,
    signature = null,
    challenge = null,
    verification = null,
    payload = '',
    ip = null,
    secondCheck = false,
    checkOut = false,
  }) {
    this.studentId = studentId;
    this.session = session;
    this.scannedAt = scannedAt;
    this.location = location ? Object.freeze({ ...location }) : null;
    this.deviceHash = deviceHash;
    this.publicKey = publicKey;
    this.signature = signature;
    this.challenge = challenge;
    this.verification = verification;
    this.payload = payload;
    this.ip = ip;
    this.secondCheck = secondCheck;
    this.checkOut = checkOut;
    Object.freeze(this);
  }
}
