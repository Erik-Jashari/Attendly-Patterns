/* eslint-disable no-unused-vars */

/**
 * «interface» Public interface of the reports module (DDD 8.2 I, Tabela 8-4).
 * Used by ReportsController and AbsenceLimitWarner; no other module depends on reports.
 * Errors are DomainErrors (common/errors): NotFoundError, ForbiddenError, InvalidInputError.
 *
 * @typedef {import('./AttendanceReport.js').AttendanceReport} AttendanceReport
 * @typedef {import('./CourseAttendance.js').CourseAttendance} CourseAttendance
 * @typedef {import('./ExportFile.js').ExportFile} ExportFile
 */
export class IReportsService {
  /**
   * The courses the logged-in professor teaches, ordered by code, for choosing a report (C0).
   * @param {string} professorId the logged-in professor
   * @returns {Promise<{ id: string, code: string, name: string }[]>} may be empty
   * @throws InvalidInputError
   */
  getProfessorCourses(professorId) {
    throw new Error('Not implemented');
  }

  /**
   * The attendance report of one course for one period (FR-10), for the groups the professor teaches in it.
   * Students of other groups who came are listed as guests and count in no number. Changes nothing.
   * @param {string} courseId
   * @param {string} professorId the logged-in professor
   * @param {Date} from start of the period (inclusive)
   * @param {Date} to end of the period (inclusive)
   * @returns {Promise<AttendanceReport>}
   * @throws NotFoundError, ForbiddenError, InvalidInputError
   */
  generateReport(courseId, professorId, from, to) {
    throw new Error('Not implemented');
  }

  /**
   * The same report as a file of a registered format (CSV, PDF, XLSX; FR-11). The exporter also gets
   * `sessionList`, one row per student per session. Changes nothing.
   * @param {string} courseId
   * @param {string} professorId
   * @param {Date} from
   * @param {Date} to
   * @param {string} format 'csv', 'pdf' or 'xlsx'
   * @returns {Promise<ExportFile>}
   * @throws NotFoundError, ForbiddenError, InvalidInputError
   */
  exportReport(courseId, professorId, from, to, format) {
    throw new Error('Not implemented');
  }

  /**
   * The logged-in student's history and limit status per course (FR-12, FR-13). Changes nothing.
   * @param {string} studentId the logged-in student
   * @returns {Promise<CourseAttendance[]>}
   */
  getStudentOverview(studentId) {
    throw new Error('Not implemented');
  }

  /**
   * Weekly attendance rate and a weekday × start-hour heatmap of the professor's groups, over every
   * CLOSED session up to now (Phase 6 charts). Changes nothing.
   * @param {string} courseId
   * @param {string} professorId the logged-in professor
   * @returns {Promise<import('./CourseTrends.js').CourseTrends>}
   * @throws NotFoundError, ForbiddenError, InvalidInputError
   */
  getCourseTrends(courseId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * The professor's own students of the course with limitStatus WARNING or OVER_LIMIT: over the limit first, then by
   * unexcused absences (most first), then by name. Changes nothing.
   * @param {string} courseId
   * @param {string} professorId the logged-in professor
   * @returns {Promise<{ courseId: string, maxAbsences: number, students: object[] }>}
   * @throws NotFoundError, ForbiddenError, InvalidInputError
   */
  getAtRiskStudents(courseId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * Pairs of the professor's own active students who scan within seconds of each other in nearly every closed session,
   * more often than chance explains (PairDetector). A hint for the professor; changes nothing.
   * @param {string} courseId
   * @param {string} professorId the logged-in professor
   * @returns {Promise<{ courseId: string, pairs: { students: { studentId: string, studentNumber: string,
   *   fullName: string }[], together: number, shared: number }[] }>}
   * @throws NotFoundError, ForbiddenError, InvalidInputError
   */
  getScanPairs(courseId, professorId) {
    throw new Error('Not implemented');
  }

  /**
   * The limit standing of the given students (only those with an ACTIVE enrollment) in a course.
   * Each one has `maxAbsences` (the limit of their professor, null = no limit) and `professorIds`: who
   * teaches their home group, without those who set no limit. Used by AbsenceLimitWarner; not offered over HTTP, so there is no professor check.
   * @param {string} courseId
   * @param {string[]} studentIds
   * @returns {Promise<{ course: object, students: object[] }>}
   * @throws NotFoundError, InvalidInputError
   */
  getLimitStandings(courseId, studentIds) {
    throw new Error('Not implemented');
  }

  /**
   * So that a professor hears about a student over the limit once, however the limit changes: remembers who
   * was reported, and forgets those who are no longer over.
   * @param {string} courseId
   * @param {{over: string[], notOver: string[]}} studentIds
   * @returns {Promise<string[]>} the students over the limit who were not reported before this call
   */
  claimOverLimitNotices(courseId, studentIds) {
    throw new Error('Not implemented');
  }

  /**
   * Admin: every course's attendance rate and how many students are near or over the limit.
   * @returns {Promise<{ generatedAt: Date, attendanceRate: number | null,
   *   courses: import('./CourseOverview.js').CourseOverview[] }>}
   */
  getUniversityOverview() {
    throw new Error('Not implemented');
  }

  /**
   * Registers an export format; from now on exportReport() uses it for e.format().
   * @param {import('./ReportExporter.js').ReportExporter} exporter
   * @throws InvalidInputError (null, or no format()/export())
   */
  registerExporter(exporter) {
    throw new Error('Not implemented');
  }
}
