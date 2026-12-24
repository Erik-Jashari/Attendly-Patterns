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

  /**
   * The records that count for their students: without a rejected visit to another group, and without a visit in
   * a week whose own session was attended or replaced, so a lecture followed twice counts once.
   * `{ all: true }` gives every record, e.g. for a list of who was where.
   * A COVERED record has `coveredWith`: { groups: string[], professor: string, date: Date }.
   */
  getRecords(courseId, from, to, options) {
    throw new Error('Not implemented');
  }

  /** One student's records that count (see getRecords), newest first. */
  getStudentRecords(studentId) {
    throw new Error('Not implemented');
  }

  /**
   * Whether the admin marked the student as behind on payment. Only for the student: it never refuses a scan and
   * is never given to a professor. @returns {Promise<boolean>}
   */
  isPaymentOverdue(studentId) {
    throw new Error('Not implemented');
  }

  getSessionRecords(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * Every enrolled student of the course with their record (or null), for the professor: { student, record, group,
   * guest, usualProfessor }. In a session with groups, `guest` marks students of other groups, with the professor
   * who usually teaches them the course; without groups, `group` is null and nobody is a guest.
   */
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
