/**
 * «constant» One course's row in the admin's university overview (Phase 6).
 * Only CLOSED sessions count; the limit counts use the whole course, like the report.
 */
export class CourseOverview {
  /**
   * @param {object} data
   * @param {string} data.courseId
   * @param {string} data.courseCode
   * @param {string} data.courseName
   * @param {string[]} data.professors full names
   * @param {number} data.students ACTIVE enrollments
   * @param {number} data.closedSessions
   * @param {number | null} data.attendanceRate
   * @param {number} data.studentsWarning students with limitStatus WARNING
   * @param {number} data.studentsOverLimit students with limitStatus OVER_LIMIT
   */
  constructor({
    courseId,
    courseCode,
    courseName,
    professors,
    students,
    closedSessions,
    attendanceRate,
    studentsWarning,
    studentsOverLimit,
  }) {
    this.courseId = courseId;
    this.courseCode = courseCode;
    this.courseName = courseName;
    this.professors = Object.freeze([...professors]);
    this.students = students;
    this.closedSessions = closedSessions;
    this.attendanceRate = attendanceRate;
    this.studentsWarning = studentsWarning;
    this.studentsOverLimit = studentsOverLimit;
    Object.freeze(this);
  }
}
