/* eslint-disable no-unused-vars */

/** Public interface of the attendance module (used by its controller, reports, justifications and admin). */
export class IAttendanceService {
  /**
   * A one-time value for the student's next scan; the phone signs it with the scan.
   * @param {string} studentId
   * @returns {{challenge: string, expiresAt: Date}}
   */
  issueChallenge(studentId) {
    throw new Error('Not implemented');
  }

  /**
   * @param {string} tokenValue
   * @param {string} studentId
   * @param {{location?: import('./ScanContext.js').ScanLocation | null, publicKey?: string | null,
   *   signature?: string | null, challenge?: string | null, verification?: string | null, ip?: string | null}} [origin]
   *   the signature covers scanPayload({ challenge, token, location });
   *   `verification` comes from PasskeyService, for sessions that ask for face, fingerprint or PIN
   */
  scan(tokenValue, studentId, origin) {
    throw new Error('Not implemented');
  }

  markExcused(recordId) {
    throw new Error('Not implemented');
  }

  getRecord(recordId) {
    throw new Error('Not implemented');
  }

  getRecords(courseId, from, to) {
    throw new Error('Not implemented');
  }

  getStudentRecords(studentId) {
    throw new Error('Not implemented');
  }

  getSessionRecords(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /** Every enrolled student of the session with their record (or null), for the professor. */
  getSessionRoster(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /** Scan attempts of the session that look like cheating, newest first. */
  getFlaggedAttempts(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /** The professor marks a student who has no record yet. Requires a note; audited. */
  markManually(sessionId, studentId, status, note, actor) {
    throw new Error('Not implemented');
  }

  /** The professor changes the status of an existing record. Requires a note; audited. */
  changeStatus(recordId, status, note, actor) {
    throw new Error('Not implemented');
  }

  /**
   * The professor confirms or rejects a scan that waits for review. Rejecting requires a note; audited.
   * @param {'CONFIRMED' | 'REJECTED'} decision
   */
  reviewRecord(recordId, decision, note, actor) {
    throw new Error('Not implemented');
  }

  /** Forgets the student's registered device (new phone). @returns {Promise<boolean>} false if none */
  resetDevice(studentId) {
    throw new Error('Not implemented');
  }

  /**
   * Observer: from now on the listener hears about new ABSENT records (session closed, manual mark).
   * @param {import('./AbsencesRecordedListener.js').AbsencesRecordedListener} listener
   * @throws InvalidInputError (no onAbsencesRecorded method)
   */
  addAbsencesRecordedListener(listener) {
    throw new Error('Not implemented');
  }
}
