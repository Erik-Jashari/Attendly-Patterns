/* eslint-disable no-unused-vars */

/**
 * «interface» Public interface of the sessions module ("Services Provided").
 * Used by SessionsController and by other modules: attendance (validateToken, getSession,
 * addSessionClosedListener), reports (getSession) and notifications (addSessionCancelledListener).
 * Errors are DomainErrors (common/errors).
 *
 * @typedef {import('./ClassSession.js').ClassSession} ClassSession
 * @typedef {import('./QrToken.js').QrToken} QrToken
 * @typedef {import('./SessionClosedListener.js').SessionClosedListener} SessionClosedListener
 * @typedef {import('./SessionCancelledListener.js').SessionCancelledListener} SessionCancelledListener
 * @typedef {{id: string, role: string, ip?: string | null}} Actor the logged-in user
 * @typedef {{courseId: string, professorId: string, roomId: string, weekday: number,
 *            startTime: string, endTime: string, groupIds?: string[]}} TimetableSlotInput groupIds: none
 *   = the whole course, only for a course that is not assigned to groups
 */
export class ISessionsService {
  // ---------- one session ----------

  /**
   * Opens a SCHEDULED session and creates its first QR token.
   * @param {string} sessionId
   * @param {string} professorId the logged-in professor
   * @returns {Promise<ClassSession>} the session with status OPEN
   * @throws NotFoundError, ForbiddenError, InvalidStateError
   */
  openSession(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * Closes an OPEN session and notifies every SessionClosedListener exactly once.
   * @param {string} sessionId
   * @param {string} professorId the logged-in professor
   * @returns {Promise<void>}
   * @throws NotFoundError, ForbiddenError, InvalidStateError
   */
  closeSession(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * Cancels a SCHEDULED session (the lesson does not take place) and notifies every
   * SessionCancelledListener exactly once. The session's professor or an admin may cancel.
   * @param {string} sessionId
   * @param {Actor} actor
   * @param {string} reason shown to the students (3–300 characters)
   * @returns {Promise<ClassSession>} the session with status CANCELLED
   * @throws NotFoundError, ForbiddenError, InvalidStateError, InvalidInputError
   */
  cancelSession(sessionId, actor, reason) {
    throw new Error('Not implemented');
  }

  /**
   * Moves the end time of a SCHEDULED or OPEN session later, e.g. when the lesson runs over.
   * @param {string} sessionId
   * @param {string} professorId the logged-in professor
   * @param {number} minutes 5–120
   * @returns {Promise<ClassSession>} the session with the new endTime
   * @throws NotFoundError, ForbiddenError, InvalidStateError, InvalidInputError
   */
  extendSession(sessionId, professorId, minutes) {
    throw new Error('Not implemented');
  }

  /**
   * Returns the current token of an OPEN session; creates a new one if the latest has expired
   * (and publishes it as a live TOKEN event).
   * @param {string} sessionId
   * @param {string | null} [professorId] when given, only the session's professor may see the code
   * @returns {Promise<QrToken>}
   * @throws NotFoundError, ForbiddenError, InvalidStateError
   */
  getCurrentToken(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * The session, only for the professor who conducts it (e.g. before opening its live events).
   * @param {string} sessionId
   * @param {string} professorId
   * @returns {Promise<ClassSession>}
   * @throws NotFoundError, ForbiddenError
   */
  getOwnSession(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * Tells attendance whether a scanned token is valid now, and for which session.
   * A value without a valid signature is rejected before the database is asked.
   * A session with "two codes in a row" only accepts two consecutive codes joined together.
   * @param {string} value the scanned token value, or two joined with ScanCode.join()
   * @returns {Promise<ClassSession>} the OPEN session the token belongs to (with its room)
   * @throws InvalidTokenError (empty, forged, unknown, expired, not in a row, or session not OPEN;
   *   reason SCAN_CLOSED when scanning time is over)
   */
  validateToken(value) {
    throw new Error('Not implemented');
  }

  // ---------- second check ----------

  /**
   * Starts the second check of an open session now instead of at its random moment.
   * @param {string} sessionId
   * @param {string} professorId the logged-in professor
   * @returns {Promise<ClassSession>} the session with secondCheckAt = now
   * @throws NotFoundError, ForbiddenError, InvalidStateError
   */
  startSecondCheck(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * @param {string} sessionId
   * @param {string} professorId the logged-in professor
   * @returns {Promise<{studentIds: string[]}>} the students who confirmed in the second check
   * @throws NotFoundError, ForbiddenError
   */
  getSecondCheck(sessionId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * Notes that a student scanned during the second check (called by attendance).
   * @param {string} sessionId
   * @param {string} studentId
   * @returns {Promise<boolean>} false if no second check is running
   * @throws NotFoundError
   */
  confirmSecondCheck(sessionId, studentId) {
    throw new Error('Not implemented');
  }

  // ---------- scanning rules of a course ----------

  /**
   * @param {string} professorId
   * @returns {Promise<object[]>} the professor's courses with their level, changed settings and absence limit
   */
  getCourseSecurities(professorId) {
    throw new Error('Not implemented');
  }

  /**
   * Saves a course's level and changed settings, which apply from the next session that opens, and the
   * professor's absence limit, which counts at once and notifies nobody by itself.
   * @param {Actor} actor a professor of the course, or an admin
   * @param {string} courseId
   * @param {{level: string, overrides?: object, absenceLimit?: import('@attendly/shared').AbsenceLimitTypeValue,
   *   ownMaxAbsences?: number | null}} choice without `absenceLimit` the limit stays as it is
   * @returns {Promise<object>} what was saved, with `courseId`
   * @throws NotFoundError, ForbiddenError, InvalidInputError
   */
  saveCourseSecurity(actor, courseId, choice) {
    throw new Error('Not implemented');
  }

  /**
   * @param {string} sessionId
   * @returns {Promise<ClassSession>} with its room (position and radius) and lateAfterMinutes
   * @throws NotFoundError
   */
  getSession(sessionId) {
    throw new Error('Not implemented');
  }

  // ---------- lists ----------

  /**
   * The professor's sessions on one day, ordered by startTime (may be empty), each with its enrolledCount.
   * @param {string} professorId
   * @param {Date} date
   * @returns {Promise<ClassSession[]>}
   * @throws InvalidInputError (invalid date)
   */
  getSessionsForProfessor(professorId, date) {
    throw new Error('Not implemented');
  }

  /**
   * Sessions between two days (at most one year), optionally of one course. For the admin.
   * @param {{courseId?: string, from: Date, to: Date}} filter
   * @returns {Promise<ClassSession[]>}
   * @throws InvalidInputError
   */
  listSessions(filter) {
    throw new Error('Not implemented');
  }

  /**
   * Creates a one-off session that is not in the timetable (e.g. a make-up lesson). Admin only.
   * Clashes are refused, and the same lesson again only adds its groups, as in saveTimetableSlot().
   * @param {Actor} actor
   * @param {{courseId: string, professorId: string, roomId: string, date: string,
   *          startTime: string, endTime: string, groupIds?: string[]}} data date "YYYY-MM-DD", times "HH:MM"
   * @returns {Promise<ClassSession>} the new SCHEDULED session, or the one that got the groups
   * @throws NotFoundError, InvalidInputError, InvalidStateError
   */
  createSession(actor, data) {
    throw new Error('Not implemented');
  }

  // ---------- timetable ----------

  /**
   * @param {string} semesterId
   * @returns {Promise<object[]>} the weekly slots of the semester, by weekday and time
   */
  listTimetable(semesterId) {
    throw new Error('Not implemented');
  }

  /**
   * Creates (slotId null) or changes a weekly slot. Refuses a slot that overlaps another slot in
   * the same room, of the same professor or of one of its groups. A new slot with the course, professor,
   * room and time of an existing one adds its groups to that one.
   *
   * The sessions follow at once: a new slot gets one for every teaching week, a changed one has its future
   * SCHEDULED sessions changed. Nothing is saved if one of them clashes with a real session of its day.
   * Temporary moves stay; a move for the rest of the semester ends when the day, time or room changes.
   * @param {Actor} actor
   * @param {string | null} slotId
   * @param {string} semesterId
   * @param {TimetableSlotInput} data
   * @returns {Promise<object>} the saved slot
   * @throws NotFoundError, InvalidInputError, InvalidStateError
   */
  saveTimetableSlot(actor, slotId, semesterId, data) {
    throw new Error('Not implemented');
  }

  /**
   * Deletes a slot and its future SCHEDULED sessions (past sessions stay, with their attendance).
   * @param {Actor} actor
   * @param {string} slotId
   * @returns {Promise<{removedSessions: number}>}
   * @throws NotFoundError
   */
  deleteTimetableSlot(actor, slotId) {
    throw new Error('Not implemented');
  }

  /**
   * Moves a weekly lesson to another day, time or room, for some weeks or the rest of the semester; after that
   * it is back at its normal time by itself. Each session stays in its own week, because visits to other
   * groups are matched by week. Moving it to its normal time undoes a move.
   * @param {Actor} actor
   * @param {string} slotId
   * @param {{weekday: number, startTime: string, endTime: string, roomId: string, from: string, weeks: number | null}} data
   *   `from` "YYYY-MM-DD", any day of the first week; `weeks` null = the rest of the semester
   * @returns {Promise<object>} the slot, with `movedSessions` and `onHolidays` (how many fall on a holiday, so
   *   they do not take place)
   * @throws NotFoundError, InvalidInputError, InvalidStateError (a clash, or nothing to move)
   */
  moveTimetableSlot(actor, slotId, data) {
    throw new Error('Not implemented');
  }

  /**
   * Before the dates of a semester are saved: would the sessions they add clash with others?
   * @param {{id: string, startDate: Date, endDate: Date, teachingWeeks: number, holidays: Date[]}} semester the new dates
   * @returns {Promise<void>}
   * @throws InvalidStateError
   */
  checkSemesterCalendar(semester) {
    throw new Error('Not implemented');
  }

  /**
   * After the dates of a semester changed: creates the missing future sessions of its timetable and deletes
   * the SCHEDULED ones that no longer fit. The others are not touched.
   * @param {Actor} actor
   * @param {string} semesterId
   * @returns {Promise<{created: number, removed: number}>}
   * @throws NotFoundError
   */
  updateSemesterSessions(actor, semesterId) {
    throw new Error('Not implemented');
  }

  /**
   * Who teaches which group of the course: whose report a student is in, and who hears about their absences
   * and justifications. Used by reports and justifications.
   * @param {string} courseId
   * @returns {Promise<import('./CourseTeaching.js').CourseTeaching>}
   * @throws NotFoundError
   */
  getTeaching(courseId) {
    throw new Error('Not implemented');
  }

  // ---------- observers ----------

  /**
   * Registers a listener that is notified of every session that closes from now on.
   * @param {SessionClosedListener} listener
   * @throws InvalidInputError (null, or no onSessionClosed method)
   */
  addSessionClosedListener(listener) {
    throw new Error('Not implemented');
  }

  /**
   * Registers a listener that is notified of every session that is cancelled from now on.
   * @param {SessionCancelledListener} listener
   * @throws InvalidInputError (null, or no onSessionCancelled method)
   */
  addSessionCancelledListener(listener) {
    throw new Error('Not implemented');
  }

  /**
   * Registers a listener that is notified of every weekly lesson the admin moves from now on.
   * @param {import('./LessonMovedListener.js').LessonMovedListener} listener
   * @throws InvalidInputError (null, or no onLessonMoved method)
   */
  addLessonMovedListener(listener) {
    throw new Error('Not implemented');
  }
}
