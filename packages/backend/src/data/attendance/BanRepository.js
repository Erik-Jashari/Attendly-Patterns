import { Database } from '../../common/database/prisma.client.js';

const BAN = {
  courseId: true,
  professorId: true,
  studentId: true,
  reason: true,
  createdAt: true,
  course: { select: { code: true, name: true } },
  professor: { select: { title: true, firstName: true, lastName: true, staffType: true } },
};

/** The students professors banned from their sessions of a course. A row exists only while the ban lasts. */
export class BanRepository {
  get #db() {
    return Database.getClient();
  }

  /** @param {{courseId: string, professorId: string, studentId: string}} key */
  find({ courseId, professorId, studentId }) {
    return this.#db.courseBan.findUnique({
      where: { courseId_professorId_studentId: { courseId, professorId, studentId } },
      select: BAN,
    });
  }

  findByProfessor(courseId, professorId) {
    return this.#db.courseBan.findMany({ where: { courseId, professorId }, select: BAN });
  }

  findByStudent(studentId) {
    return this.#db.courseBan.findMany({ where: { studentId }, select: BAN, orderBy: { createdAt: 'desc' } });
  }

  /** @returns the new ban, or null if the student is already banned */
  async create(data) {
    try {
      return await this.#db.courseBan.create({ data, select: BAN });
    } catch (err) {
      if (err.code === 'P2002') return null;
      throw err;
    }
  }

  /** @returns {Promise<boolean>} false if there was no such ban */
  async delete({ courseId, professorId, studentId }) {
    const { count } = await this.#db.courseBan.deleteMany({ where: { courseId, professorId, studentId } });
    return count > 0;
  }

  async teaches(professorId, courseId) {
    return (await this.#db.course.count({ where: { id: courseId, professors: { some: { id: professorId } } } })) > 0;
  }

  async isEnrolled(studentId, courseId) {
    return (await this.#db.enrollment.count({ where: { studentId, courseId, status: 'ACTIVE' } })) > 0;
  }
}
