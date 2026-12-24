/* eslint-disable no-unused-vars */

/**
 * @typedef {object} LessonTime
 * @property {number} weekday ISO: 1 = Monday … 7 = Sunday
 * @property {string} startTime "HH:MM"
 * @property {string} endTime "HH:MM"
 * @property {string} roomName
 *
 * @typedef {object} LessonMoved
 * @property {string} courseId
 * @property {string} courseCode
 * @property {string} professorId
 * @property {string[]} groupIds the groups of the lesson; none = the whole course
 * @property {LessonTime} from
 * @property {LessonTime} to
 * @property {Date} firstWeek the Monday of the first moved week
 * @property {Date | null} lastWeek the Monday of the last one; null = the rest of the semester
 */

/**
 * «interface» Observer (design pattern): implemented by anyone who wants to know when the admin moves a
 * weekly lesson, e.g. notifications, which tell its professor and students the new time.
 * Register it with ISessionsService.addLessonMovedListener() in app.js.
 */
export class LessonMovedListener {
  /**
   * Called once for each move, not once for each week.
   * @param {LessonMoved} move
   * @returns {Promise<void> | void}
   */
  onLessonMoved(move) {
    throw new Error('Not implemented');
  }
}
