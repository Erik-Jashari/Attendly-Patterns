import { Database } from '../../common/database/prisma.client.js';

/** Every session record comes with its course's code and name, its room with the location, and its groups. */
const SESSION_INCLUDE = Object.freeze({
  course: { select: { code: true, name: true } },
  room: { include: { location: true } },
  groups: {
    select: { group: { select: { id: true, name: true, direction: { select: { name: true } } } } },
    orderBy: { group: { name: 'asc' } },
  },
});

const SLOT_INCLUDE = Object.freeze({
  course: { select: { code: true, name: true, lateAfterMinutes: true } },
  professor: { select: { firstName: true, lastName: true, title: true } },
  room: { select: { name: true, location: { select: { name: true } } } },
  groups: { select: { groupId: true } },
});

/**
 * Only class of the sessions module that talks to the database (ClassSession, QrToken and
 * TimetableSlot tables; it also reads the shared Course, Room and Semester data it needs).
 * Returns plain Prisma records and contains no business rules: data may not import business,
 * so SessionsService turns the records into domain objects with ClassSession.fromRecord().
 */
export class SessionsRepository {
  #db;

  /** @param {import('@prisma/client').PrismaClient} [db] */
  constructor(db = Database.getClient()) {
    this.#db = db;
  }

  // ---------- sessions ----------

  /** @returns SessionRecord (with course and room) or null */
  findById(id) {
    return this.#db.classSession.findUnique({ where: { id }, include: SESSION_INCLUDE });
  }

  /**
   * The professor's sessions on one day, ordered by startTime, each with the number of students
   * actively enrolled in its course (Enrollment is shared data), for the "12 / 40" counter.
   */
  findByProfessorAndDate(professorId, date) {
    return this.#db.classSession.findMany({
      where: { professorId, date },
      orderBy: { startTime: 'asc' },
      include: {
        ...SESSION_INCLUDE,
        course: {
          select: { code: true, name: true, _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } } },
        },
      },
    });
  }

  /** Sessions between two days (inclusive), optionally of one course. */
  findBetween({ courseId, from, to }) {
    return this.#db.classSession.findMany({
      where: { date: { gte: from, lte: to }, ...(courseId ? { courseId } : {}) },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      include: SESSION_INCLUDE,
      take: 2000,
    });
  }

  /** All OPEN sessions (few at any moment); SessionsService decides which have ended. */
  findOpen() {
    return this.#db.classSession.findMany({ where: { status: 'OPEN' }, include: SESSION_INCLUDE });
  }

  /**
   * Compare-and-set: changes the status (and the extra fields) only if the status is currently
   * `from`, in one UPDATE (… WHERE id = ? AND status = ?), so two concurrent calls can never both succeed.
   * @returns {Promise<boolean>} true if this call changed the row
   */
  async updateStatusIf(id, from, to, extra = {}) {
    const { count } = await this.#db.classSession.updateMany({
      where: { id, status: from },
      data: { ...extra, status: to },
    });
    return count === 1;
  }

  /**
   * Changes fields only if the status is still `status` (e.g. extending a session that is
   * being closed at the same moment changes nothing).
   * @returns {Promise<boolean>} true if this call changed the row
   */
  async updateIf(id, status, data) {
    const { count } = await this.#db.classSession.updateMany({ where: { id, status }, data });
    return count === 1;
  }

  /** @returns the created SessionRecord (with course and room) */
  createSession(data) {
    return this.#db.classSession.create({ data, include: SESSION_INCLUDE });
  }

  /**
   * Creates many sessions of timetable slots at once, each with its slot's groups; a session whose
   * (timetableSlotId, date) already exists is skipped.
   * @returns {Promise<number>} how many were created
   */
  async createSessions(rows) {
    if (rows.length === 0) return 0;
    const groupsOfSlot = new Map(rows.map((row) => [row.timetableSlotId, row.groupIds]));
    return this.#db.$transaction(async (tx) => {
      const created = await tx.classSession.createManyAndReturn({
        data: rows.map(({ groupIds: _groupIds, ...row }) => row),
        skipDuplicates: true,
        select: { id: true, timetableSlotId: true },
      });
      await tx.sessionGroup.createMany({
        data: created.flatMap(({ id, timetableSlotId }) =>
          groupsOfSlot.get(timetableSlotId).map((groupId) => ({ sessionId: id, groupId })),
        ),
      });
      return created.length;
    });
  }

  /**
   * Deletes the SCHEDULED sessions of a slot from `fromDate` on. Scheduled sessions were never
   * opened, so they have no tokens or attendance records.
   * @returns {Promise<number>} how many were deleted
   */
  async deleteScheduledOfSlot(timetableSlotId, fromDate) {
    const { count } = await this.#db.classSession.deleteMany({
      where: { timetableSlotId, status: 'SCHEDULED', date: { gte: fromDate } },
    });
    return count;
  }

  // ---------- QR tokens ----------

  /**
   * Saves the token with the lifetime QrTokenFactory gave it (not the column default),
   * so changing QrTokenFactory.LIFETIME_SECONDS is enough to change the lifetime.
   * @returns the saved TokenRecord
   */
  saveToken(sessionId, value, createdAt, lifetime) {
    return this.#db.qrToken.create({ data: { sessionId, value, createdAt, lifetime } });
  }

  /** @returns the newest TokenRecord of the session, or null */
  findLatestToken(sessionId) {
    return this.#db.qrToken.findFirst({
      where: { sessionId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * One query on the unique index of QrToken.value, with the session (and its room) included,
   * so validateToken stays fast.
   * @returns TokenRecord with `session`, or null
   */
  findTokenByValue(value) {
    return this.#db.qrToken.findUnique({
      where: { value },
      include: { session: { include: SESSION_INCLUDE } },
    });
  }

  // ---------- shared data the sessions module reads ----------

  /** @returns {{id, code, semesterId, lateAfterMinutes, professors: {id}[]} | null} */
  findCourse(id) {
    return this.#db.course.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        semesterId: true,
        lateAfterMinutes: true,
        professors: { select: { id: true } },
      },
    });
  }

  findRoom(id) {
    return this.#db.room.findUnique({ where: { id } });
  }

  // ---------- scanning rules, per professor and course ----------

  /** The courses a professor teaches, each with the rules they saved (null if never changed). */
  async findTaughtCourses(professorId) {
    const courses = await this.#db.course.findMany({
      where: { professors: { some: { id: professorId } } },
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        requireLocation: true,
        lateAfterMinutes: true,
        security: { where: { professorId }, select: { level: true, overrides: true } },
      },
    });
    return courses.map((course) => ({ ...course, security: course.security[0] ?? null }));
  }

  /** `security` is what this professor saved for the course.
   * @returns {{id, code, requireLocation, professors: {id}[], security: {level, overrides} | null} | null} */
  async findCourseSecurity(courseId, professorId) {
    const course = await this.#db.course.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        code: true,
        requireLocation: true,
        professors: { select: { id: true } },
        security: { where: { professorId }, select: { level: true, overrides: true } },
      },
    });
    return course && { ...course, security: course.security[0] ?? null };
  }

  /** Saves the same rules for each of the professors. */
  saveCourseSecurity(courseId, professorIds, level, overrides) {
    return this.#db.$transaction(
      professorIds.map((professorId) =>
        this.#db.courseSecurity.upsert({
          where: { courseId_professorId: { courseId, professorId } },
          create: { courseId, professorId, level, overrides },
          update: { level, overrides },
        }),
      ),
    );
  }

  // ---------- second check ----------

  /** A second scan by the same student changes nothing. */
  saveSecondCheck(sessionId, studentId) {
    return this.#db.secondCheckConfirmation.createMany({ data: [{ sessionId, studentId }], skipDuplicates: true });
  }

  findSecondChecks(sessionId) {
    return this.#db.secondCheckConfirmation.findMany({ where: { sessionId }, select: { studentId: true } });
  }

  findSemester(id) {
    return this.#db.semester.findUnique({ where: { id } });
  }

  // ---------- timetable ----------

  /** The slots of a semester with course, professor and room names, by weekday and start time. */
  findSlots(semesterId) {
    return this.#db.timetableSlot.findMany({
      where: { semesterId },
      orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
      include: SLOT_INCLUDE,
    });
  }

  findSlot(id) {
    return this.#db.timetableSlot.findUnique({ where: { id }, include: SLOT_INCLUDE });
  }

  /** The other slots on the same weekday of the semester (for the overlap check). */
  findSlotsOnWeekday(semesterId, weekday) {
    return this.#db.timetableSlot.findMany({ where: { semesterId, weekday }, include: SLOT_INCLUDE });
  }

  createSlot(data) {
    return this.#db.timetableSlot.create({ data, include: SLOT_INCLUDE });
  }

  updateSlot(id, data) {
    return this.#db.timetableSlot.update({ where: { id }, data, include: SLOT_INCLUDE });
  }

  deleteSlot(id) {
    return this.#db.timetableSlot.delete({ where: { id } });
  }
}
