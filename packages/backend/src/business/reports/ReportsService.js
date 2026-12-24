import { AttendanceMethod, AttendanceStatus, SessionStatus, professorName } from '@attendly/shared';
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
import { ProfessorScope } from './ProfessorScope.js';
import { StudentSummary } from './StudentSummary.js';

/** The limit counts for the whole course, so records are read from the very beginning up to `to`. */
const MIN_DATE = new Date(0);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Order of the at-risk list: over the limit first, then near it. */
const RISK_ORDER = { [LimitStatus.OVER_LIMIT]: 0, [LimitStatus.WARNING]: 1 };

/**
 * Applies the rules of the reports module (DDD 8.2, op-specs 9-2 to 9-4).
 * Reads: attendance records come from IAttendanceService, sessions from ISessionsService,
 * courses and students from ReportsRepository. Every report is computed on request; the only thing stored is
 * who was already reported over the limit (claimOverLimitNotices).
 * The absence limit is the one of the professor of the student's group (CourseTeaching.maxAbsencesOf).
 * A professor's numbers cover the groups they teach in the course (ProfessorScope).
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
    return (await this.#report(courseId, professorId, from, to)).report;
  }

  /** The report, with what its session list is made of. */
  async #report(courseId, professorId, from, to) {
    if (!courseId || !professorId) throw new InvalidInputError('Mungon lënda ose profesori.');
    if (!isValidDate(from) || !isValidDate(to)) throw new InvalidInputError('Periudha nuk është e vlefshme.');
    if (from > to) throw new InvalidInputError('Data "nga" nuk mund të jetë pas datës "deri".');

    const { course, teaching, scope } = await this.#scopeOf(courseId, professorId);

    // All records up to `to`, then filtered in memory (DDD 11). Only the counted ones make the numbers; the
    // others (e.g. a lecture followed twice) are still in the lists of who was where.
    const [counted, everything] = await Promise.all([
      this.#attendance.getRecords(courseId, MIN_DATE, to),
      this.#attendance.getRecords(courseId, MIN_DATE, to, { all: true }),
    ]);
    const countedIds = new Set(counted.map(({ id }) => id));
    const isInPeriod = ({ session }) => session.date >= from && session.date <= to;
    const allClosed = await this.#closedRecords(everything);
    const closed = allClosed.filter(({ record }) => countedIds.has(record.id));
    const inPeriod = closed.filter(isInPeriod);

    const summaries = scope.students.map((student) => {
      const mine = (list) => list.filter(({ record }) => record.studentId === student.id);
      const items = mine(inPeriod);
      const periodRecords = items.map(({ record }) => record);
      const m = this.#calculator.unexcusedAbsences(mine(closed).map(({ record }) => record));
      return new StudentSummary({
        studentId: student.id,
        studentNumber: student.studentNumber ?? '',
        fullName: `${student.firstName} ${student.lastName}`,
        group: student.group ?? null,
        visits: items.filter((item) => scope.wasThere(item) && scope.isVisit(item)).length,
        present: this.#calculator.countByStatus(periodRecords, AttendanceStatus.PRESENT),
        late: this.#calculator.countByStatus(periodRecords, AttendanceStatus.LATE),
        absent: this.#calculator.countByStatus(periodRecords, AttendanceStatus.ABSENT),
        excused: this.#calculator.countByStatus(periodRecords, AttendanceStatus.EXCUSED),
        attendanceRate: this.#calculator.attendanceRate(periodRecords),
        unexcusedAbsences: m,
        limitStatus: this.#calculator.limitStatus(m, teaching.maxAbsencesOf(student.group?.id)),
      });
    });

    const own = inPeriod.filter((item) => scope.isOwnRecord(item));
    const rateOf = (items) => this.#calculator.attendanceRate(items.map(({ record }) => record));
    const report = new AttendanceReport({
      courseId: course.id,
      courseCode: course.code,
      courseName: course.name,
      generatedAt: this.#now(),
      periodFrom: from,
      periodTo: to,
      attendanceRate: rateOf(own),
      studentsOverLimit: summaries.filter((s) => s.limitStatus === LimitStatus.OVER_LIMIT).length,
      students: summaries,
      groups: scope.groups.map((group) => ({
        ...group,
        students: scope.students.filter((s) => s.group?.id === group.id).length,
        attendanceRate: rateOf(own.filter(({ record }) => scope.groupIdOf(record) === group.id)),
      })),
      guests: await this.#guests(allClosed.filter((item) => isInPeriod(item) && scope.isGuest(item)), scope, teaching),
    });
    return { report, scope, items: allClosed.filter(isInPeriod) };
  }

  /** One row per student of another group who came, with the lectures they followed here. */
  async #guests(items, scope, teaching) {
    if (items.length === 0) return [];
    const { students, groups } = await this.#namesOf(items, scope);
    const professors = await this.#professorNames(
      [...groups.keys()].flatMap((groupId) => teaching.professorsOf(groupId)),
    );
    const guests = new Map();
    for (const { record, session } of [...items].sort(byStart)) {
      const groupId = scope.groupIdOf(record);
      const guest = guests.get(record.studentId) ?? {
        ...students.get(record.studentId),
        group: groups.get(groupId) ?? null,
        professors: teaching.professorsOf(groupId).map((id) => professors.get(id)),
        visits: [],
      };
      guest.visits.push({ date: session.date, status: record.status });
      guests.set(record.studentId, guest);
    }
    return [...guests.values()].sort((a, b) => a.fullName.localeCompare(b.fullName, 'sq'));
  }

  /**
   * The list of who was where: one row per student per session, for the own students in every session and for
   * everybody in the sessions the professor conducted, so both professors have a visit. A rejected visit is left
   * out: the student was not there and did not have to be.
   */
  async #sessionList(items, scope, course) {
    const rows = items
      .filter((item) => scope.isOwnRecord(item) || scope.isConducted(item))
      .filter((item) => scope.wasThere(item) || !scope.isVisit(item));
    const { students, groups } = await this.#namesOf(rows, scope);
    const professors = await this.#professorNames(rows.map(({ session }) => session.professorId));

    const followedWith = (item) => {
      if (item.record.coveredWith) return item.record.coveredWith.groups;
      if (!scope.wasThere(item)) return [];
      if (scope.isVisit(item)) return item.session.groups.map(({ name }) => name);
      const own = item.session.groups?.find(({ id }) => id === scope.groupIdOf(item.record));
      return own ? [own.name] : []; // a session of the whole course is not followed with a group
    };
    const compare = (a, b) => (a ?? '').localeCompare(b ?? '', 'sq', { numeric: true });
    return rows
      .map((item) => ({
        date: item.session.date,
        startTime: item.session.startTime,
        course: `${course.code} ${course.name}`,
        ...students.get(item.record.studentId),
        group: groups.get(scope.groupIdOf(item.record))?.name ?? null,
        followedWith: followedWith(item).join(', '),
        professor: professors.get(item.session.professorId) ?? '',
        status: item.record.status,
      }))
      .sort((a, b) => byStart({ session: a }, { session: b }) || compare(a.group, b.group) || compare(a.fullName, b.fullName));
  }

  /** The students (also those no longer enrolled) and the groups of the records, by id. */
  async #namesOf(items, scope) {
    const unique = (ids) => [...new Set(ids.filter(Boolean))];
    const [students, groups] = await Promise.all([
      this.#repository.findStudents(unique(items.map(({ record }) => record.studentId))),
      this.#repository.findGroups(unique(items.map(({ record }) => scope.groupIdOf(record)))),
    ]);
    return {
      students: new Map(
        students.map((s) => [
          s.id,
          { studentId: s.id, studentNumber: s.studentNumber ?? '', fullName: `${s.firstName} ${s.lastName}` },
        ]),
      ),
      groups: new Map(groups.map((group) => [group.id, group])),
    };
  }

  /** @returns {Promise<Map<string, string>>} professor id → name with the title */
  async #professorNames(ids) {
    const professors = await this.#repository.findProfessors([...new Set(ids.filter(Boolean))]);
    return new Map(professors.map((professor) => [professor.id, professorName(professor)]));
  }

  async exportReport(courseId, professorId, from, to, format) {
    const exporter = this.#exporters.get(String(format ?? '').toLowerCase());
    if (!exporter) {
      const known = [...this.#exporters.keys()].join(', ') || 'asnjë';
      throw new InvalidInputError(`Formati "${format}" nuk mbështetet (të lejuara: ${known}).`);
    }
    const { report, scope, items } = await this.#report(courseId, professorId, from, to);
    const course = { code: report.courseCode, name: report.courseName };
    const sessionList = await this.#sessionList(items, scope, course);
    const file = await exporter.export(report.with({ sessionList })); // an exporter may be async (PDF)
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

    const [courses, groupId] = await Promise.all([
      this.#repository.findCoursesByIds([...byCourse.keys()]),
      this.#repository.findHomeGroupId(studentId),
    ]);
    const teachings = await Promise.all(courses.map(({ id }) => this.#sessions.getTeaching(id)));
    return courses
      .map((course, index) => {
        const maxAbsences = teachings[index].maxAbsencesOf(groupId);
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
          maxAbsences,
          limitStatus: this.#calculator.limitStatus(m, maxAbsences),
        });
      })
      .sort((a, b) => a.courseName.localeCompare(b.courseName, 'sq'));
  }

  async getCourseTrends(courseId, professorId) {
    if (!courseId || !professorId) throw new InvalidInputError('Mungon lënda ose profesori.');
    const { course, scope } = await this.#scopeOf(courseId, professorId);
    const now = this.#now();
    const closed = (await this.#closedRecords(await this.#attendance.getRecords(courseId, MIN_DATE, now))).filter(
      (item) => scope.isOwnRecord(item),
    );

    /**
     * Groups the records by a key and computes, for each group, the counts and the rate. A visit to another
     * professor counts as attended, but their session is not one of this professor's.
     */
    const group = (items, keyOf) => {
      const groups = new Map();
      for (const item of items) {
        const key = keyOf(item.session);
        const entry = groups.get(key) ?? { sessions: new Set(), records: [] };
        if (scope.isOwnSession(item)) entry.sessions.add(item.session.id);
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

    const weeks = group(closed, (session) => isoDay(mondayOf(session.date)))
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
    const inOwnSessions = closed.filter((item) => scope.isOwnSession(item));
    const heatmap = group(inOwnSessions, (session) => `${weekdayOf(session.date)}-${session.startTime.getHours()}`)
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
    const { course, teaching, scope } = await this.#scopeOf(courseId, professorId);
    const students = await this.#standings(course, scope.students, teaching);
    return {
      courseId: course.id,
      maxAbsences: teaching.limitOf(professorId), // each student also has the limit that counts for them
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
    const { course, scope } = await this.#scopeOf(courseId, professorId);
    const students = new Map(
      scope.students.map((s) => [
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
    const teaching = await this.#sessions.getTeaching(courseId);
    const standings = await this.#standings(course, students, teaching);
    // Somebody who set no limit does not want to hear about it, even if a colleague of the same group has one.
    const professorsOf = ({ group }) => teaching.professorsOf(group?.id).filter((id) => teaching.limitOf(id) !== null);
    return { course, students: standings.map((s) => ({ ...s, professorIds: professorsOf(s) })) };
  }

  async claimOverLimitNotices(courseId, { over, notOver }) {
    if (notOver.length > 0) await this.#repository.clearOverLimitNotices(courseId, notOver);
    const claimed = [];
    for (const studentId of over) {
      if (await this.#repository.claimOverLimitNotice(courseId, studentId, this.#now())) claimed.push(studentId);
    }
    return claimed;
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
      const teaching = await this.#sessions.getTeaching(course.id);
      const statuses = course.students.map(({ id, groupId }) =>
        this.#calculator.limitStatus(
          this.#calculator.unexcusedAbsences(records.filter((r) => r.studentId === id)),
          teaching.maxAbsencesOf(groupId),
        ),
      );
      rows.push(
        new CourseOverview({
          courseId: course.id,
          courseCode: course.code,
          courseName: course.name,
          professors: course.professors,
          students: course.students.length,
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
   * @param {{ id: string }} course
   * @param {{ id: string, studentNumber: string | null, firstName: string, lastName: string }[]} students
   * @param {import('../sessions/CourseTeaching.js').CourseTeaching} teaching
   */
  async #standings(course, students, teaching) {
    if (students.length === 0) return [];
    const closed = await this.#closedRecords(await this.#attendance.getRecords(course.id, MIN_DATE, this.#now()));
    return students.map((student) => {
      const m = this.#calculator.unexcusedAbsences(
        closed.filter(({ record }) => record.studentId === student.id).map(({ record }) => record),
      );
      const maxAbsences = teaching.maxAbsencesOf(student.group?.id);
      return {
        studentId: student.id,
        studentNumber: student.studentNumber ?? '',
        fullName: `${student.firstName} ${student.lastName}`,
        group: student.group ?? null,
        unexcusedAbsences: m,
        maxAbsences, // null = no limit
        remaining: maxAbsences === null ? null : maxAbsences - m,
        limitStatus: this.#calculator.limitStatus(m, maxAbsences),
      };
    });
  }

  /**
   * The course, who teaches its groups, and which students and records are this professor's.
   * NotFoundError if the course does not exist, ForbiddenError if the professor does not teach it.
   */
  async #scopeOf(courseId, professorId) {
    const course = await this.#repository.findCourse(courseId);
    if (!course) throw new NotFoundError('Lënda nuk u gjet.');
    if (!(await this.#repository.teachesCourse(professorId, courseId))) {
      throw new ForbiddenError('Nuk e jepni këtë lëndë.');
    }
    const [teaching, students] = await Promise.all([
      this.#sessions.getTeaching(courseId),
      this.#repository.findActiveStudents(courseId),
    ]);
    return { course, teaching, scope: new ProfessorScope({ professorId, teaching, students }) };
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

function byStart(a, b) {
  return a.session.startTime - b.session.startTime;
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
