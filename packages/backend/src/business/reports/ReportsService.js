import { AttendanceMethod, AttendanceStatus, SessionStatus } from '@attendly/shared';
import {
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AttendanceCalculator } from './AttendanceCalculator.js';
import { AttendanceReport } from './AttendanceReport.js';
import { CourseAttendance } from './CourseAttendance.js';
import { CourseOverview } from './CourseOverview.js';
import { CourseTrends } from './CourseTrends.js';
import { ExportFile } from './ExportFile.js';
import { IReportsService } from './IReportsService.js';
import { LimitStatus } from './LimitStatus.js';
import { PairDetector } from './PairDetector.js';
import { StudentSummary } from './StudentSummary.js';

/** The limit counts for the whole course, so records are read from the very beginning up to `to`. */
const MIN_DATE = new Date(0);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Order of the at-risk list: over the limit first, then near it. */
const RISK_ORDER = { [LimitStatus.OVER_LIMIT]: 0, [LimitStatus.WARNING]: 1 };

/**
 * Applies the rules of the reports module (DDD 8.2, op-specs 9-2 to 9-4).
 * Only reads: attendance records come from IAttendanceService, sessions from ISessionsService,
 * courses and students from ReportsRepository. Nothing is stored; every report is computed on request.
 */
export class ReportsService extends IReportsService {
  #repository;
  #attendance;
  #sessions;
  #calculator;
  #pairDetector;
  #now;
  /**
   * Strategy: the registered export formats, format() → exporter. Filled by app.js.
   * @type {Map<string, import('./ReportExporter.js').ReportExporter>}
   */
  #exporters = new Map();

  /**
   * Dependencies come from app.js (constructor injection), so tests can pass fakes.
   * @param {object} deps
   * @param {import('../../data/reports/ReportsRepository.js').ReportsRepository} deps.repository
   * @param {import('../attendance/IAttendanceService.js').IAttendanceService} deps.attendance
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {AttendanceCalculator} [deps.calculator]
   * @param {PairDetector} [deps.pairDetector]
   * @param {() => Date} [deps.now]
   */
  constructor({
    repository,
    attendance,
    sessions,
    calculator = new AttendanceCalculator(),
    pairDetector = new PairDetector(),
    now = () => new Date(),
  }) {
    super();
    this.#repository = repository;
    this.#attendance = attendance;
    this.#sessions = sessions;
    this.#calculator = calculator;
    this.#pairDetector = pairDetector;
    this.#now = now;
  }

  async getProfessorCourses(professorId) {
    if (!professorId) throw new InvalidInputError('Mungon profesori.');
    return this.#repository.findCoursesTaughtBy(professorId);
  }

  async generateReport(courseId, professorId, from, to) {
    if (!courseId || !professorId) throw new InvalidInputError('Mungon lënda ose profesori.');
    if (!isValidDate(from) || !isValidDate(to)) throw new InvalidInputError('Periudha nuk është e vlefshme.');
    if (from > to) throw new InvalidInputError('Data "nga" nuk mund të jetë pas datës "deri".');

    const course = await this.#checkTeacher(courseId, professorId);
    const students = await this.#repository.findActiveStudents(courseId);

    // One call for all records up to `to`, then filtered in memory (DDD 11).
    const records = await this.#attendance.getRecords(courseId, MIN_DATE, to);
    const closed = await this.#closedRecords(records);
    const inPeriod = closed.filter(({ session }) => session.date >= from && session.date <= to);

    const summaries = students.map((student) => {
      const mine = (list) => list.filter(({ record }) => record.studentId === student.id).map(({ record }) => record);
      const periodRecords = mine(inPeriod);
      const m = this.#calculator.unexcusedAbsences(mine(closed));
      return new StudentSummary({
        studentId: student.id,
        studentNumber: student.studentNumber ?? '',
        fullName: `${student.firstName} ${student.lastName}`,
        present: this.#calculator.countByStatus(periodRecords, AttendanceStatus.PRESENT),
        late: this.#calculator.countByStatus(periodRecords, AttendanceStatus.LATE),
        absent: this.#calculator.countByStatus(periodRecords, AttendanceStatus.ABSENT),
        excused: this.#calculator.countByStatus(periodRecords, AttendanceStatus.EXCUSED),
        attendanceRate: this.#calculator.attendanceRate(periodRecords),
        unexcusedAbsences: m,
        limitStatus: this.#calculator.limitStatus(m, course.maxAbsences),
      });
    });

    return new AttendanceReport({
      courseId: course.id,
      courseCode: course.code,
      courseName: course.name,
      generatedAt: this.#now(),
      periodFrom: from,
      periodTo: to,
      attendanceRate: this.#calculator.attendanceRate(inPeriod.map(({ record }) => record)),
      studentsOverLimit: summaries.filter((s) => s.limitStatus === LimitStatus.OVER_LIMIT).length,
      students: summaries,
    });
  }

  async exportReport(courseId, professorId, from, to, format) {
    const exporter = this.#exporters.get(String(format ?? '').toLowerCase());
    if (!exporter) {
      const known = [...this.#exporters.keys()].join(', ') || 'asnjë';
      throw new InvalidInputError(`Formati "${format}" nuk mbështetet (të lejuara: ${known}).`);
    }
    const report = await this.generateReport(courseId, professorId, from, to);
    const file = await exporter.export(report); // an exporter may be async (PDF)
    return new ExportFile({
      fileName: `raporti_${report.courseCode}_${isoDay(from)}_${isoDay(to)}.${exporter.format()}`,
      mimeType: file.mimeType,
      content: file.content,
    });
  }

  registerExporter(exporter) {
    if (typeof exporter?.format !== 'function' || typeof exporter.export !== 'function') {
      throw new InvalidInputError('Eksportuesi duhet të ketë format() dhe export().');
    }
    this.#exporters.set(exporter.format().toLowerCase(), exporter);
  }

  async getStudentOverview(studentId) {
    if (!studentId) throw new InvalidInputError('Mungon studenti.');

    const records = await this.#attendance.getStudentRecords(studentId); // newest first
    const closed = await this.#closedRecords(records);

    /** @type {Map<string, { record: object, session: object }[]>} courseId → records, order kept */
    const byCourse = new Map();
    for (const item of closed) {
      const list = byCourse.get(item.session.courseId) ?? [];
      list.push(item);
      byCourse.set(item.session.courseId, list);
    }

    const courses = await this.#repository.findCoursesByIds([...byCourse.keys()]);
    return courses
      .map((course) => {
        const items = byCourse.get(course.id);
        const m = this.#calculator.unexcusedAbsences(items.map(({ record }) => record));
        return new CourseAttendance({
          courseId: course.id,
          courseName: course.name,
          records: items.map(({ record, session }) => ({
            id: record.id,
            sessionId: session.id,
            date: session.date,
            startTime: session.startTime,
            scannedAt: record.scannedAt,
            status: record.status,
            coveredWith: record.coveredWith ?? null, // followed with another group: which, with whom and when
          })),
          unexcusedAbsences: m,
          maxAbsences: course.maxAbsences,
          limitStatus: this.#calculator.limitStatus(m, course.maxAbsences),
        });
      })
      .sort((a, b) => a.courseName.localeCompare(b.courseName, 'sq'));
  }

  async getCourseTrends(courseId, professorId) {
    if (!courseId || !professorId) throw new InvalidInputError('Mungon lënda ose profesori.');
    const course = await this.#checkTeacher(courseId, professorId);
    const now = this.#now();
    const closed = await this.#closedRecords(await this.#attendance.getRecords(courseId, MIN_DATE, now));

    /** Groups the records by a key and computes, for each group, the counts and the rate. */
    const group = (keyOf) => {
      const groups = new Map();
      for (const item of closed) {
        const key = keyOf(item.session);
        const entry = groups.get(key) ?? { sessions: new Set(), records: [] };
        entry.sessions.add(item.session.id);
        entry.records.push(item.record);
        groups.set(key, entry);
      }
      return [...groups].map(([key, { sessions, records }]) => ({
        key,
        sessions: sessions.size,
        records,
        attendanceRate: this.#calculator.attendanceRate(records),
      }));
    };

    const weeks = group((session) => isoDay(mondayOf(session.date)))
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(({ key, sessions, records, attendanceRate }) => ({
        weekStart: key,
        sessions,
        present: this.#calculator.countByStatus(records, AttendanceStatus.PRESENT),
        late: this.#calculator.countByStatus(records, AttendanceStatus.LATE),
        absent: this.#calculator.countByStatus(records, AttendanceStatus.ABSENT),
        excused: this.#calculator.countByStatus(records, AttendanceStatus.EXCUSED),
        attendanceRate,
      }));

    // session.date is a calendar day (stored as UTC midnight); startTime is a moment, read in server time.
    const heatmap = group((session) => `${weekdayOf(session.date)}-${session.startTime.getHours()}`)
      .map(({ key, sessions, attendanceRate }) => {
        const [weekday, hour] = key.split('-').map(Number);
        return { weekday, hour, sessions, attendanceRate };
      })
      .sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);

    return new CourseTrends({
      courseId: course.id,
      courseCode: course.code,
      courseName: course.name,
      generatedAt: now,
      attendanceRate: this.#calculator.attendanceRate(closed.map(({ record }) => record)),
      weeks,
      heatmap,
    });
  }

  async getAtRiskStudents(courseId, professorId) {
    if (!courseId || !professorId) throw new InvalidInputError('Mungon lënda ose profesori.');
    const course = await this.#checkTeacher(courseId, professorId);
    const students = await this.#standings(course, await this.#repository.findActiveStudents(courseId));
    return {
      courseId: course.id,
      maxAbsences: course.maxAbsences,
      students: students
        .filter((s) => s.limitStatus !== LimitStatus.OK)
        .sort(
          (a, b) =>
            RISK_ORDER[a.limitStatus] - RISK_ORDER[b.limitStatus] ||
            b.unexcusedAbsences - a.unexcusedAbsences ||
            a.fullName.localeCompare(b.fullName, 'sq'),
        ),
    };
  }

  async getScanPairs(courseId, professorId) {
    if (!courseId || !professorId) throw new InvalidInputError('Mungon lënda ose profesori.');
    const course = await this.#checkTeacher(courseId, professorId);
    const students = new Map(
      (await this.#repository.findActiveStudents(courseId)).map((s) => [
        s.id,
        { studentId: s.id, studentNumber: s.studentNumber ?? '', fullName: `${s.firstName} ${s.lastName}` },
      ]),
    );
    const closed = await this.#closedRecords(await this.#attendance.getRecords(courseId, MIN_DATE, this.#now()));

    /** @type {Map<string, object[]>} sessionId → its real scans (marks by hand have no scan time) */
    const scans = new Map();
    for (const { record } of closed) {
      const { sessionId, studentId, method, status, scannedAt } = record;
      const there = status === AttendanceStatus.PRESENT || status === AttendanceStatus.LATE;
      if (method !== AttendanceMethod.QR || !there || !scannedAt || !students.has(studentId)) continue;
      scans.set(sessionId, [...(scans.get(sessionId) ?? []), { studentId, scannedAt }]);
    }
    const pairs = this.#pairDetector.detect([...scans.values()]).map(({ studentIds, together, shared }) => ({
      students: studentIds.map((id) => students.get(id)),
      together,
      shared,
    }));
    return { courseId: course.id, pairs };
  }

  async getLimitStandings(courseId, studentIds) {
    if (!courseId) throw new InvalidInputError('Mungon lënda.');
    const course = await this.#repository.findCourse(courseId);
    if (!course) throw new NotFoundError('Lënda nuk u gjet.');
    const wanted = new Set(studentIds);
    const students = (await this.#repository.findActiveStudents(courseId)).filter((s) => wanted.has(s.id));
    return { course, students: await this.#standings(course, students) };
  }

  async getUniversityOverview() {
    const now = this.#now();
    const courses = await this.#repository.findAllCoursesWithStudents();
    const rows = [];
    const allRecords = [];
    // One course after the other, so a big university does not open hundreds of queries at once.
    for (const course of courses) {
      const closed = await this.#closedRecords(await this.#attendance.getRecords(course.id, MIN_DATE, now));
      const records = closed.map(({ record }) => record);
      allRecords.push(...records);
      const statuses = course.studentIds.map((studentId) =>
        this.#calculator.limitStatus(
          this.#calculator.unexcusedAbsences(records.filter((r) => r.studentId === studentId)),
          course.maxAbsences,
        ),
      );
      rows.push(
        new CourseOverview({
          courseId: course.id,
          courseCode: course.code,
          courseName: course.name,
          professors: course.professors,
          students: course.studentIds.length,
          closedSessions: new Set(closed.map(({ session }) => session.id)).size,
          attendanceRate: this.#calculator.attendanceRate(records),
          studentsWarning: statuses.filter((x) => x === LimitStatus.WARNING).length,
          studentsOverLimit: statuses.filter((x) => x === LimitStatus.OVER_LIMIT).length,
        }),
      );
    }
    return { generatedAt: now, attendanceRate: this.#calculator.attendanceRate(allRecords), courses: rows };
  }

  /**
   * Each student's unexcused absences over every CLOSED session of the course up to now,
   * and the resulting LimitStatus. One getRecords() call for the whole course.
   * @param {{ id: string, maxAbsences: number }} course
   * @param {{ id: string, studentNumber: string | null, firstName: string, lastName: string }[]} students
   */
  async #standings(course, students) {
    if (students.length === 0) return [];
    const closed = await this.#closedRecords(await this.#attendance.getRecords(course.id, MIN_DATE, this.#now()));
    return students.map((student) => {
      const m = this.#calculator.unexcusedAbsences(
        closed.filter(({ record }) => record.studentId === student.id).map(({ record }) => record),
      );
      return {
        studentId: student.id,
        studentNumber: student.studentNumber ?? '',
        fullName: `${student.firstName} ${student.lastName}`,
        unexcusedAbsences: m,
        maxAbsences: course.maxAbsences,
        remaining: course.maxAbsences - m,
        limitStatus: this.#calculator.limitStatus(m, course.maxAbsences),
      };
    });
  }

  /** NotFoundError if the course does not exist, ForbiddenError if the professor does not teach it. */
  async #checkTeacher(courseId, professorId) {
    const course = await this.#repository.findCourse(courseId);
    if (!course) throw new NotFoundError('Lënda nuk u gjet.');
    if (!(await this.#repository.teachesCourse(professorId, courseId))) {
      throw new ForbiddenError('Nuk e jepni këtë lëndë.');
    }
    return course;
  }

  /**
   * Pairs each record with its session and keeps only CLOSED sessions.
   * getSession() is called ONCE per distinct session, not once per record (NFR-4).
   */
  async #closedRecords(records) {
    const ids = [...new Set(records.map((r) => r.sessionId))];
    const sessions = await Promise.all(ids.map((id) => this.#sessions.getSession(id)));
    const byId = new Map(sessions.map((s) => [s.id, s]));
    return records
      .map((record) => ({ record, session: byId.get(record.sessionId) }))
      .filter(({ session }) => session?.status === SessionStatus.CLOSED);
  }
}

function isValidDate(d) {
  return d instanceof Date && !Number.isNaN(d.getTime());
}

/** @param {Date} d @returns {string} YYYY-MM-DD */
function isoDay(d) {
  return d.toISOString().slice(0, 10);
}

/** @param {Date} day a calendar day at UTC midnight @returns {number} 0 = Monday … 6 = Sunday */
function weekdayOf(day) {
  return (day.getUTCDay() + 6) % 7;
}

/** @param {Date} day a calendar day at UTC midnight @returns {Date} the Monday of its week */
function mondayOf(day) {
  return new Date(day.getTime() - weekdayOf(day) * DAY_MS);
}
