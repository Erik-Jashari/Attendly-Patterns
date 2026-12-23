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
   * @param {string | null} [data.deviceHash] hash of the browser's persistent device id
   * @param {string | null} [data.ip]
   * @param {boolean} [data.secondCheck] the session's second check is running
   */
  constructor({ studentId, session, scannedAt, location = null, deviceHash = null, ip = null, secondCheck = false }) {
    this.studentId = studentId;
    this.session = session;
    this.scannedAt = scannedAt;
    this.location = location ? Object.freeze({ ...location }) : null;
    this.deviceHash = deviceHash;
    this.ip = ip;
    this.secondCheck = secondCheck;
    Object.freeze(this);
  }
}
