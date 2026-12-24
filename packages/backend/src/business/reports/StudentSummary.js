/**
 * «constant» One student's row in an AttendanceReport. Only holds values; never changes after creation.
 */
export class StudentSummary {
  /**
   * @param {object} data
   * @param {string} data.studentId
   * @param {string} data.studentNumber
   * @param {string} data.fullName
   * @param {import('./AttendanceReport.js').ReportGroup | null} [data.group] the home group
   * @param {number} [data.visits] how many of the present and late ones were with another group
   * @param {number} data.present PRESENT records in the period
   * @param {number} data.late LATE records in the period
   * @param {number} data.absent ABSENT records in the period
   * @param {number} data.excused EXCUSED records in the period
   * @param {number | null} data.attendanceRate percentage in the period, null if no counted records
   * @param {number} data.unexcusedAbsences m: ABSENT records of the course up to `to`
   * @param {import('@attendly/shared').LimitStatusValue} data.limitStatus
   */
  constructor({
    studentId,
    studentNumber,
    fullName,
    group = null,
    visits = 0,
    present,
    late,
    absent,
    excused,
    attendanceRate,
    unexcusedAbsences,
    limitStatus,
  }) {
    this.studentId = studentId;
    this.studentNumber = studentNumber;
    this.fullName = fullName;
    this.group = group;
    this.visits = visits;
    this.present = present;
    this.late = late;
    this.absent = absent;
    this.excused = excused;
    this.attendanceRate = attendanceRate;
    this.unexcusedAbsences = unexcusedAbsences;
    this.limitStatus = limitStatus;
    Object.freeze(this);
  }
}
