import { Database } from '../../common/database/prisma.client.js';

/**
 * Only class of the reports module that talks to the database (DDD 8.2 R, Tabela 8-3).
 * It only READS the shared concepts Course, Enrollment and Student; it writes nothing.
 * Attendance records and sessions are NOT read here: ReportsService gets them through
 * IAttendanceService and ISessionsService (rule R2/R3 of the architecture).
 */
export class ReportsRepository {
  #db;

  /** @param {import('@prisma/client').PrismaClient} [db] */
  constructor(db = Database.getClient()) {
    this.#db = db;
  }

  /**
   * @param {string} courseId
   * @returns {Promise<{ id: string, code: string, name: string, maxAbsences: number } | null>}
   */
  findCourse(courseId) {
    return this.#db.course.findUnique({
      where: { id: courseId },
      select: { id: true, code: true, name: true, maxAbsences: true },
    });
  }

  /**
   * Op-spec Tabela 9-9: true if the "teaches" link between the professor and the course exists.
   * @param {string} professorId
   * @param {string} courseId
   * @returns {Promise<boolean>}
   */
  async teachesCourse(professorId, courseId) {
    const count = await this.#db.course.count({
      where: { id: courseId, professors: { some: { id: professorId } } },
    });
    return count > 0;
  }

  /**
   * The courses the professor teaches ("teaches" link), ordered by code, for the course choice
   * on ReportsPage (Tabela 9-9b).
   * @param {string} professorId
   * @returns {Promise<{ id: string, code: string, name: string }[]>}
   */
  findCoursesTaughtBy(professorId) {
    return this.#db.course.findMany({
      where: { professors: { some: { id: professorId } } },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    });
  }

  /**
   * The students with an ACTIVE enrollment in the course, read with one query (NFR-4),
   * ordered by last name and first name.
   * @param {string} courseId
   * @returns {Promise<{ id: string, studentNumber: string | null, firstName: string, lastName: string }[]>}
   */
  async findActiveStudents(courseId) {
    const enrollments = await this.#db.enrollment.findMany({
      where: { courseId, status: 'ACTIVE' },
      select: {
        student: { select: { id: true, studentNumber: true, firstName: true, lastName: true } },
      },
      orderBy: [{ student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
    });
    return enrollments.map((e) => e.student);
  }

  /**
   * The courses of the student's overview (FR-13), in one query.
   * @param {string[]} ids
   * @returns {Promise<{ id: string, code: string, name: string, maxAbsences: number }[]>}
   */
  findCoursesByIds(ids) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.#db.course.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, name: true, maxAbsences: true },
    });
  }

  /**
   * The active professors of the course, who are told when a student goes over the limit.
   * @param {string} courseId
   * @returns {Promise<string[]>}
   */
  async findCourseProfessorIds(courseId) {
    const course = await this.#db.course.findUnique({
      where: { id: courseId },
      select: { professors: { where: { isActive: true }, select: { id: true } } },
    });
    return course?.professors.map((p) => p.id) ?? [];
  }

  /**
   * Every course with its professors and the ids of its ACTIVE students, in one query,
   * ordered by code (the admin's university overview).
   * @returns {Promise<{ id: string, code: string, name: string, maxAbsences: number,
   *   professors: string[], studentIds: string[] }[]>}
   */
  async findAllCoursesWithStudents() {
    const courses = await this.#db.course.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        maxAbsences: true,
        professors: { select: { firstName: true, lastName: true }, orderBy: { lastName: 'asc' } },
        enrollments: { where: { status: 'ACTIVE' }, select: { studentId: true } },
      },
      orderBy: { code: 'asc' },
    });
    return courses.map(({ professors, enrollments, ...course }) => ({
      ...course,
      professors: professors.map((p) => `${p.firstName} ${p.lastName}`),
      studentIds: enrollments.map((e) => e.studentId),
    }));
  }
}
