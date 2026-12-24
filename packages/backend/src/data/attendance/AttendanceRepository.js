import { professorName } from '@attendly/shared';
import { Database } from '../../common/database/prisma.client.js';

const STUDENT_NAME = { select: { firstName: true, lastName: true } };
const MARKED_BY = { select: { firstName: true, lastName: true } };
const PROFESSOR = { select: { firstName: true, lastName: true, title: true, staffType: true } };
const GROUP = { select: { id: true, name: true, direction: { select: { name: true } }, location: { select: { name: true } } } };

/** The session of a record as the visit rules need it, and the visit that covers the record. */
const WITH_SESSION = {
  session: {
    select: { courseId: true, date: true, startTime: true, status: true, groups: { select: { groupId: true } } },
  },
};
const COVERED_BY = {
  coveredBy: {
    select: {
      session: { select: { date: true, professor: PROFESSOR, groups: { select: { group: { select: { name: true } } } } } },
    },
  },
};

/** `coveredWith`: with which groups and professor, and when, a COVERED session was followed; null otherwise. */
function withVisit({ coveredBy, ...record }) {
  const visit = coveredBy?.session;
  const coveredWith = visit
    ? { groups: visit.groups.map(({ group }) => group.name).sort(), professor: professorName(visit.professor), date: visit.date }
    : null;
  return { ...record, coveredWith };
}

function withSession({ session: { groups, ...session }, ...record }) {
  return withVisit({ ...record, session: { ...session, groupIds: groups.map(({ groupId }) => groupId) } });
}

function groupView(group) {
  return group && { id: group.id, name: group.name, direction: group.direction?.name ?? null, location: group.location.name };
}

/** Only class of the attendance module that talks to the database. */
export class AttendanceRepository {
  get #db() {
    return Database.getClient();
  }

  // ---------- records ----------

  /** @returns the new record, or null if this student already has one for the session */
  async create({
    sessionId,
    studentId,
    scannedAt,
    status,
    method = 'QR',
    markedById = null,
    note = null,
    reviewStatus = null,
    riskScore = 0,
    riskReasons = [],
    homeGroupId = null,
  }) {
    try {
      return await this.#db.attendanceRecord.create({
        data: {
          sessionId,
          studentId,
          scannedAt,
          status,
          method,
          markedById,
          note,
          reviewStatus,
          riskScore,
          riskReasons: [...riskReasons],
          homeGroupId,
        },
      });
    } catch (err) {
      if (err.code === 'P2002') return null; // unique (sessionId, studentId): concurrent scan
      throw err;
    }
  }

  findById(id) {
    return this.#db.attendanceRecord.findUnique({ where: { id } });
  }

  findBySessionAndStudent(sessionId, studentId) {
    return this.#db.attendanceRecord.findUnique({
      where: { sessionId_studentId: { sessionId, studentId } },
    });
  }

  /** With each student's name (for the professor's live list), in scan order. */
  findBySession(sessionId) {
    return this.#db.attendanceRecord.findMany({
      where: { sessionId },
      include: { student: STUDENT_NAME },
      orderBy: { scannedAt: 'asc' },
    });
  }

  /**
   * Every actively enrolled student of the course with their record for the session (or null),
   * plus records of students who are no longer enrolled. Sorted by last name.
   * `group` is the home group: the one saved on the record, or else the student's current one.
   */
  async findRoster(sessionId, courseId) {
    const [enrollments, records] = await Promise.all([
      this.#db.enrollment.findMany({
        where: { courseId, status: 'ACTIVE' },
        select: { student: { select: { id: true, firstName: true, lastName: true, studentNumber: true, homeGroup: GROUP } } },
      }),
      this.#db.attendanceRecord.findMany({
        where: { sessionId },
        include: {
          student: { select: { id: true, firstName: true, lastName: true, studentNumber: true, homeGroup: GROUP } },
          markedBy: MARKED_BY,
          homeGroup: GROUP,
          ...COVERED_BY,
        },
      }),
    ]);
    const row = ({ homeGroup, ...student }, record, group) => ({ student, group: groupView(group ?? homeGroup), record });
    const byStudent = new Map(
      records.map(({ student, homeGroup, ...record }) => [student.id, row(student, withVisit(record), homeGroup)]),
    );
    for (const { student } of enrollments) {
      if (!byStudent.has(student.id)) byStudent.set(student.id, row(student, null, null));
    }
    return [...byStudent.values()].sort(
      (a, b) =>
        a.student.lastName.localeCompare(b.student.lastName, 'sq') ||
        a.student.firstName.localeCompare(b.student.firstName, 'sq'),
    );
  }

  /**
   * Records with their `session` (course, date, status, groupIds) and `coveredWith`, newest session first.
   * @param {{courseId?: string, studentIds?: string[], from?: Date, to?: Date}} filter
   */
  async findWithSessions({ courseId, studentIds, from, to }) {
    const records = await this.#db.attendanceRecord.findMany({
      where: { studentId: studentIds && { in: studentIds }, session: { courseId, date: { gte: from, lte: to } } },
      include: { ...WITH_SESSION, ...COVERED_BY },
      orderBy: { session: { startTime: 'desc' } },
    });
    return records.map(withSession);
  }

  /**
   * Replaces a missed session with a visit (COVERED), or makes it an absence again (`visitId` null). Atomic:
   * nothing changes if the record changed since it was read, or if the visit already covers another one.
   * @returns {Promise<boolean>}
   */
  async setCoveredBy({ id, status, coveredById }, visitId) {
    try {
      const { count } = await this.#db.attendanceRecord.updateMany({
        where: { id, status, coveredById },
        data: { status: visitId ? 'COVERED' : 'ABSENT', coveredById: visitId },
      });
      return count === 1;
    } catch (err) {
      if (err.code === 'P2002') return false;
      throw err;
    }
  }

  /**
   * Who usually teaches the course to each group: the professor with the most sessions of it.
   * @returns {Promise<Map<string, string>>} group id → name
   */
  async findUsualProfessors(courseId, groupIds) {
    const inGroups = { groupId: { in: groupIds } };
    const sessions = await this.#db.classSession.findMany({
      where: { courseId, status: { not: 'CANCELLED' }, groups: { some: inGroups } },
      select: { professor: PROFESSOR, groups: { where: inGroups, select: { groupId: true } } },
    });
    const usual = new Map();
    for (const groupId of groupIds) {
      const counts = new Map();
      for (const { professor, groups } of sessions) {
        if (!groups.some((g) => g.groupId === groupId)) continue;
        const name = professorName(professor);
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      const [first] = [...counts].sort((a, b) => b[1] - a[1]);
      if (first) usual.set(groupId, first[0]);
    }
    return usual;
  }

  /** @returns {Promise<{id: string, name: string} | null>} */
  async findHomeGroup(studentId) {
    const student = await this.#db.user.findUnique({
      where: { id: studentId },
      select: { homeGroup: { select: { id: true, name: true } } },
    });
    return student?.homeGroup ?? null;
  }

  async isPaymentOverdue(studentId) {
    const student = await this.#db.user.findUnique({ where: { id: studentId }, select: { paymentOverdue: true } });
    return Boolean(student?.paymentOverdue);
  }

  findStudent(studentId) {
    return this.#db.user.findUnique({
      where: { id: studentId },
      select: { id: true, isActive: true, email: true },
    });
  }

  async isEnrolled(studentId, courseId) {
    const count = await this.#db.enrollment.count({
      where: { studentId, courseId, status: 'ACTIVE' },
    });
    return count > 0;
  }

  /** Reads the shared Course setting "scans must come from the location of the room". */
  async requiresLocation(courseId) {
    const course = await this.#db.course.findUnique({ where: { id: courseId }, select: { requireLocation: true } });
    return Boolean(course?.requireLocation);
  }

  /**
   * For the students of the session's groups; without groups, for everybody enrolled in the course.
   * Idempotent: students who already have a record are skipped.
   * @returns {Promise<string[]>} the students who really got a new ABSENT record (a second call returns [])
   */
  async createAbsentForMissing(sessionId, courseId, groupIds = []) {
    const missing = await this.#db.enrollment.findMany({
      where: {
        courseId,
        status: 'ACTIVE',
        student: {
          attendanceRecords: { none: { sessionId } },
          homeGroupId: groupIds.length > 0 ? { in: groupIds } : undefined,
        },
      },
      select: { studentId: true, student: { select: { homeGroupId: true } } },
    });
    if (missing.length === 0) return [];
    const created = await this.#db.attendanceRecord.createManyAndReturn({
      data: missing.map(({ studentId, student }) => ({
        sessionId,
        studentId,
        homeGroupId: student.homeGroupId,
        status: 'ABSENT',
        method: 'SYSTEM',
      })),
      skipDuplicates: true,
      select: { studentId: true },
    });
    return created.map((r) => r.studentId);
  }

  /** Atomic status change. @returns false if the record is not in `fromStatus` */
  async changeStatus(id, fromStatus, toStatus) {
    const { count } = await this.#db.attendanceRecord.updateMany({
      where: { id, status: fromStatus },
      data: { status: toStatus },
    });
    return count === 1;
  }

  /**
   * Atomic manual change (compare-and-set on the status).
   * @returns the updated record, or null if its status changed in the meantime
   */
  async updateManual(id, fromStatus, { status, method, markedById, note, reviewStatus }) {
    const { count } = await this.#db.attendanceRecord.updateMany({
      where: { id, status: fromStatus },
      data: { status, method, markedById, note, reviewStatus, coveredById: null }, // undefined reviewStatus = unchanged
    });
    return count === 1 ? this.findById(id) : null;
  }

  /**
   * Atomic review decision (compare-and-set on PENDING), with the other fields it changes.
   * @returns the updated record, or null if it is not waiting for review
   */
  async settleReview(id, { reviewStatus, status, method, markedById, note }) {
    const { count } = await this.#db.attendanceRecord.updateMany({
      where: { id, reviewStatus: 'PENDING' },
      data: { reviewStatus, status, method, markedById, note },
    });
    return count === 1 ? this.findById(id) : null;
  }

  /**
   * Adds a risk reason found after the scan and sends the scan to review. Atomic: a scan the professor has
   * already decided or changed by hand stays as it is, and the same reason counts once.
   * @returns {Promise<boolean>} false if nothing changed
   */
  async addRiskForReview(id, reason, points) {
    const { count } = await this.#db.attendanceRecord.updateMany({
      where: {
        id,
        method: 'QR',
        status: { in: ['PRESENT', 'LATE'] },
        OR: [{ reviewStatus: null }, { reviewStatus: 'PENDING' }],
        NOT: { riskReasons: { has: reason } },
      },
      data: { reviewStatus: 'PENDING', riskScore: { increment: points }, riskReasons: { push: reason } },
    });
    return count === 1;
  }

  /** @returns {Promise<boolean>} false if the student is not (or no longer) marked as there */
  saveLeft(id, leftAt) {
    return this.#updateIfThere(id, { leftAt });
  }

  /** @returns {Promise<boolean>} false if the student is not (or no longer) marked as there */
  saveCalled(id, calledAt) {
    return this.#updateIfThere(id, { calledAt });
  }

  async #updateIfThere(id, data) {
    const { count } = await this.#db.attendanceRecord.updateMany({
      where: { id, status: { in: ['PRESENT', 'LATE'] } },
      data,
    });
    return count === 1;
  }

  // ---------- devices ----------

  findDeviceByStudent(studentId) {
    return this.#db.device.findUnique({ where: { studentId } });
  }

  findDeviceByHash(deviceHash) {
    return this.#db.device.findUnique({ where: { deviceHash } });
  }

  /** @returns the device, or null if the student or the device is already registered (race) */
  async registerDevice(studentId, deviceHash) {
    try {
      return await this.#db.device.create({ data: { studentId, deviceHash, lastSeenAt: new Date() } });
    } catch (err) {
      if (err.code === 'P2002') return null;
      throw err;
    }
  }

  async touchDevice(studentId) {
    await this.#db.device.updateMany({ where: { studentId }, data: { lastSeenAt: new Date() } });
  }

  /** The passkey goes too: a new phone registers both again. @returns false if the student had neither */
  async deleteDevice(studentId) {
    const [devices, passkeys] = await this.#db.$transaction([
      this.#db.device.deleteMany({ where: { studentId } }),
      this.#db.passkey.deleteMany({ where: { studentId } }),
    ]);
    return devices.count + passkeys.count > 0;
  }

  /**
   * Forgets the phone that made the student's accepted scan in this session, and its passkey. A phone the student
   * registered since then (after a reset) stays.
   * @returns false if nothing was removed
   */
  async deleteDeviceOfScan(sessionId, studentId) {
    const scan = await this.#db.scanAttempt.findFirst({
      where: { sessionId, studentId, result: 'ACCEPTED' },
      select: { deviceHash: true },
      orderBy: { createdAt: 'desc' },
    });
    if (!scan?.deviceHash) return false;
    const { count } = await this.#db.device.deleteMany({ where: { studentId, deviceHash: scan.deviceHash } });
    if (count > 0) await this.#db.passkey.deleteMany({ where: { studentId } });
    return count > 0;
  }

  // ---------- passkeys ----------

  /** Whether an open session of the student's courses asks for face, fingerprint or PIN. */
  async hasOpenSessionWithUserVerification(studentId) {
    const count = await this.#db.classSession.count({
      where: {
        status: 'OPEN',
        security: { path: ['userVerification'], equals: true },
        course: { enrollments: { some: { studentId, status: 'ACTIVE' } } },
      },
    });
    return count > 0;
  }

  /** @returns {Promise<{id: string, publicKey: Uint8Array, counter: number, transports: string[]} | null>} */
  async findPasskey(studentId) {
    const passkey = await this.#db.passkey.findUnique({ where: { studentId } });
    return passkey && { ...passkey, counter: Number(passkey.counter) };
  }

  /** @returns {Promise<boolean>} false if the student already has one (race) */
  async createPasskey({ id, studentId, publicKey, counter, transports }) {
    try {
      await this.#db.passkey.create({ data: { id, studentId, publicKey, counter, transports, lastUsedAt: new Date() } });
      return true;
    } catch (err) {
      if (err.code === 'P2002') return false;
      throw err;
    }
  }

  async touchPasskey(id, counter) {
    await this.#db.passkey.updateMany({ where: { id }, data: { counter, lastUsedAt: new Date() } });
  }

  /**
   * When the student could first register a phone for this course: the semester start or their
   * enrollment, whichever is later (only the enrollment if the course has no semester).
   * @returns {Promise<Date | null>} null if they are not enrolled
   */
  async findRegistrationStart(studentId, courseId) {
    const enrollment = await this.#db.enrollment.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
      select: { enrolledAt: true, course: { select: { semester: { select: { startDate: true } } } } },
    });
    if (!enrollment) return null;
    const semesterStart = enrollment.course.semester?.startDate;
    return semesterStart > enrollment.enrolledAt ? semesterStart : enrollment.enrolledAt;
  }

  // ---------- scan log ----------

  logAttempt(data) {
    return this.#db.scanAttempt.create({ data });
  }

  /** The reasons of the student's flagged attempts in the session, each once. @returns {Promise<string[]>} */
  async findFlaggedReasons(sessionId, studentId) {
    const attempts = await this.#db.scanAttempt.findMany({
      where: { sessionId, studentId, flagged: true },
      select: { reason: true },
      distinct: ['reason'],
    });
    return attempts.map((attempt) => attempt.reason);
  }

  /**
   * Erases the exact location and IP address of attempts made before `before`; the attempts stay.
   * @returns {Promise<number>} how many attempts still had one of them
   */
  async forgetScanOrigins(before) {
    const { count } = await this.#db.scanAttempt.updateMany({
      where: {
        createdAt: { lt: before },
        OR: [{ latitude: { not: null } }, { longitude: { not: null } }, { accuracy: { not: null } }, { ip: { not: null } }],
      },
      data: { latitude: null, longitude: null, accuracy: null, ip: null },
    });
    return count;
  }

  /** Flagged attempts of a session with the student's name, newest first (at most 200). */
  findFlaggedAttempts(sessionId) {
    return this.#db.scanAttempt.findMany({
      where: { sessionId, flagged: true },
      select: {
        id: true,
        reason: true,
        latitude: true,
        longitude: true,
        accuracy: true,
        distanceMeters: true,
        ip: true,
        createdAt: true,
        student: { select: { id: true, firstName: true, lastName: true, studentNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }
}
