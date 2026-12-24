import { Database } from '../../common/database/prisma.client.js';

const STUDENT_NAME = { select: { firstName: true, lastName: true } };
const MARKED_BY = { select: { firstName: true, lastName: true } };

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
   */
  async findRoster(sessionId, courseId) {
    const [enrollments, records] = await Promise.all([
      this.#db.enrollment.findMany({
        where: { courseId, status: 'ACTIVE' },
        select: { student: { select: { id: true, firstName: true, lastName: true, studentNumber: true } } },
      }),
      this.#db.attendanceRecord.findMany({
        where: { sessionId },
        include: {
          student: { select: { id: true, firstName: true, lastName: true, studentNumber: true } },
          markedBy: MARKED_BY,
        },
      }),
    ]);
    const byStudent = new Map(records.map(({ student, ...record }) => [student.id, { student, record }]));
    for (const { student } of enrollments) {
      if (!byStudent.has(student.id)) byStudent.set(student.id, { student, record: null });
    }
    return [...byStudent.values()].sort(
      (a, b) =>
        a.student.lastName.localeCompare(b.student.lastName, 'sq') ||
        a.student.firstName.localeCompare(b.student.firstName, 'sq'),
    );
  }

  findByCourseAndPeriod(courseId, from, to) {
    return this.#db.attendanceRecord.findMany({
      where: { session: { courseId, date: { gte: from, lte: to } } },
    });
  }

  /** Newest first. */
  findByStudent(studentId) {
    return this.#db.attendanceRecord.findMany({
      where: { studentId },
      orderBy: { session: { startTime: 'desc' } },
    });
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
   * Idempotent: students who already have a record are skipped.
   * @returns {Promise<string[]>} the students who really got a new ABSENT record (a second call returns [])
   */
  async createAbsentForMissing(sessionId, courseId) {
    const missing = await this.#db.enrollment.findMany({
      where: {
        courseId,
        status: 'ACTIVE',
        student: { attendanceRecords: { none: { sessionId } } },
      },
      select: { studentId: true },
    });
    if (missing.length === 0) return [];
    const created = await this.#db.attendanceRecord.createManyAndReturn({
      data: missing.map(({ studentId }) => ({ sessionId, studentId, status: 'ABSENT', method: 'SYSTEM' })),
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
      data: { status, method, markedById, note, reviewStatus }, // undefined reviewStatus = unchanged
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
