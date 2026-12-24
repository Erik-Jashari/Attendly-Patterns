/**
 * «constant» One professor's attendance report of a course for one period (FR-10): the students of the groups
 * they teach. Not stored in the database: ReportsService computes it on every request.
 *
 * @typedef {object} ReportGroup
 * @property {string} id
 * @property {string} name
 * @property {string | null} direction
 * @property {string} location
 *
 * @typedef {object} GuestSummary a student of another group; not in any percentage or count
 * @property {string} studentId
 * @property {string} studentNumber
 * @property {string} fullName
 * @property {ReportGroup | null} group the home group
 * @property {string[]} professors who teaches that group
 * @property {{date: Date, status: string}[]} visits the lectures they followed here, oldest first
 *
 * @typedef {object} SessionListRow one student in one session
 * @property {Date} date
 * @property {Date} startTime
 * @property {string} course code and name
 * @property {string} studentNumber
 * @property {string} fullName
 * @property {string | null} group the home group at that moment
 * @property {string} followedWith the group(s) the lecture was followed with; empty if it was missed
 * @property {string} professor who conducted the session
 * @property {string} status one of AttendanceStatus
 */
export class AttendanceReport {
  /**
   * @param {object} data
   * @param {string} data.courseId
   * @param {string} data.courseCode
   * @param {string} data.courseName
   * @param {Date} data.generatedAt
   * @param {Date} data.periodFrom
   * @param {Date} data.periodTo
   * @param {number | null} data.attendanceRate percentage over all records of the period, or null
   * @param {number} data.studentsOverLimit number of students with limitStatus OVER_LIMIT
   * @param {import('./StudentSummary.js').StudentSummary[]} data.students sorted by group, then by name
   * @param {(ReportGroup & {students: number, attendanceRate: number | null})[]} [data.groups]
   * @param {GuestSummary[]} [data.guests]
   * @param {SessionListRow[]} [data.sessionList] only for an export: it is long
   */
  constructor({
    courseId,
    courseCode,
    courseName,
    generatedAt,
    periodFrom,
    periodTo,
    attendanceRate,
    studentsOverLimit,
    students,
    groups = [],
    guests = [],
    sessionList,
  }) {
    this.courseId = courseId;
    this.courseCode = courseCode;
    this.courseName = courseName;
    this.generatedAt = generatedAt;
    this.periodFrom = periodFrom;
    this.periodTo = periodTo;
    this.attendanceRate = attendanceRate;
    this.studentsOverLimit = studentsOverLimit;
    this.students = Object.freeze([...students]);
    this.groups = Object.freeze([...groups]);
    this.guests = Object.freeze([...guests]);
    this.sessionList = sessionList && Object.freeze([...sessionList]);
    Object.freeze(this);
  }

  /** A copy with some fields changed (the object itself is frozen). */
  with(changes) {
    return new AttendanceReport({ ...this, ...changes });
  }
}
