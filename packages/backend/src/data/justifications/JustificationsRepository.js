import { Database } from '../../common/database/prisma.client.js';

/** Everything of a justification except the document bytes (read only by findDocument). */
const FIELDS = Object.freeze({
  id: true,
  recordId: true,
  studentId: true,
  courseId: true,
  sessionId: true,
  reason: true,
  status: true,
  submittedAt: true,
  reviewedAt: true,
  reviewerId: true,
  reviewComment: true,
  documentName: true,
  documentType: true,
  student: { select: { firstName: true, lastName: true, studentNumber: true, homeGroup: { select: { id: true, name: true } } } },
  course: { select: { code: true, name: true } },
  reviewer: { select: { firstName: true, lastName: true, staffType: true } },
});

/** Only class of the justifications module that talks to the database. */
export class JustificationsRepository {
  get #db() {
    return Database.getClient();
  }

  /** @returns the new row, or null if the record already has a justification (unique recordId) */
  async create(data) {
    try {
      return await this.#db.justification.create({ data, select: FIELDS });
    } catch (err) {
      if (err.code === 'P2002') return null;
      throw err;
    }
  }

  findById(id) {
    return this.#db.justification.findUnique({ where: { id }, select: FIELDS });
  }

  findDocument(id) {
    return this.#db.justification.findUnique({
      where: { id },
      select: {
        id: true,
        studentId: true,
        courseId: true,
        reviewerId: true,
        documentName: true,
        documentType: true,
        documentData: true,
        student: { select: { homeGroup: { select: { id: true } } } },
      },
    });
  }

  findByStudent(studentId) {
    return this.#db.justification.findMany({ where: { studentId }, select: FIELDS });
  }

  /**
   * What a professor sees: in each course, the justifications of all students except those of `notGroupIds`, and
   * the ones this professor decided. Pending ones oldest first (first come, first decided); decided ones newest
   * first. At most 200.
   * @param {string} professorId
   * @param {{courseId: string, notGroupIds: string[]}[]} courses
   * @param {string[]} statuses
   */
  findForProfessor(professorId, courses, statuses) {
    const pending = statuses.length === 1 && statuses[0] === 'PENDING';
    return this.#db.justification.findMany({
      where: {
        status: { in: statuses },
        OR: [
          { reviewerId: professorId },
          ...courses.map(({ courseId, notGroupIds }) => ({
            courseId,
            student: { OR: [{ homeGroupId: null }, { homeGroupId: { notIn: notGroupIds } }] },
          })),
        ],
      },
      select: FIELDS,
      orderBy: pending ? { submittedAt: 'asc' } : { reviewedAt: 'desc' },
      take: 200,
    });
  }

  /** Atomic status change. @returns false if the justification is not in `fromStatus` */
  async decideIf(id, fromStatus, data) {
    const { count } = await this.#db.justification.updateMany({ where: { id, status: fromStatus }, data });
    return count === 1;
  }

  // ---------- shared data (Course and who teaches it) ----------

  findCourse(courseId) {
    return this.#db.course.findUnique({
      where: { id: courseId },
      select: { id: true, code: true, name: true, justificationDeadlineDays: true },
    });
  }

  findCourses(courseIds) {
    return this.#db.course.findMany({
      where: { id: { in: courseIds } },
      select: { id: true, code: true, name: true, justificationDeadlineDays: true },
    });
  }

  async findTaughtCourseIds(professorId) {
    const rows = await this.#db.course.findMany({ where: { professors: { some: { id: professorId } } }, select: { id: true } });
    return rows.map((row) => row.id);
  }
}
