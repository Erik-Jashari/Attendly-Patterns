/* eslint-disable no-unused-vars */

/**
 * «interface» Observer (design pattern): implemented by anyone who wants to know when students
 * get new ABSENT records, e.g. reports, which warns students who are close to or over the
 * course's absence limit. Register it with IAttendanceService.addAbsencesRecordedListener() in app.js.
 *
 * Fired after a session closes (the missing students become ABSENT) and after a professor marks
 * a student ABSENT by hand. A failing listener is only logged; it never undoes the absences.
 *
 * @typedef {object} AbsencesRecorded
 * @property {string} sessionId the session the absences belong to
 * @property {string} courseId the session's course
 * @property {string[]} studentIds the students who just got an ABSENT record (never empty)
 */
export class AbsencesRecordedListener {
  /**
   * @param {AbsencesRecorded} event
   * @returns {Promise<void> | void}
   */
  onAbsencesRecorded(event) {
    throw new Error('Not implemented');
  }
}
