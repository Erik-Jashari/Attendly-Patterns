/**
 * «constant» How attendance in one course changes over time (Phase 6, professor's charts).
 * Only CLOSED sessions count. Not stored: ReportsService computes it on every request.
 *
 * @typedef {object} WeekTrend
 * @property {string} weekStart the Monday of the week, YYYY-MM-DD
 * @property {number} sessions closed sessions in the week
 * @property {number} present
 * @property {number} late
 * @property {number} absent
 * @property {number} excused
 * @property {number | null} attendanceRate same formula as the report (EXCUSED does not count)
 *
 * @typedef {object} HeatmapCell
 * @property {number} weekday 0 = Monday … 6 = Sunday (the session's date)
 * @property {number} hour 0–23, the session's start hour (server time)
 * @property {number} sessions closed sessions that started in this slot
 * @property {number | null} attendanceRate
 */
export class CourseTrends {
  /**
   * @param {object} data
   * @param {string} data.courseId
   * @param {string} data.courseCode
   * @param {string} data.courseName
   * @param {Date} data.generatedAt
   * @param {number | null} data.attendanceRate over every closed session of the course
   * @param {WeekTrend[]} data.weeks oldest first
   * @param {HeatmapCell[]} data.heatmap only slots that had sessions, by weekday then hour
   */
  constructor({ courseId, courseCode, courseName, generatedAt, attendanceRate, weeks, heatmap }) {
    this.courseId = courseId;
    this.courseCode = courseCode;
    this.courseName = courseName;
    this.generatedAt = generatedAt;
    this.attendanceRate = attendanceRate;
    this.weeks = Object.freeze(weeks.map((w) => Object.freeze({ ...w })));
    this.heatmap = Object.freeze(heatmap.map((c) => Object.freeze({ ...c })));
    Object.freeze(this);
  }
}
