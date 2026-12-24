import { professorName } from '@attendly/shared';
import { Database } from '../../common/database/prisma.client.js';

const GROUP = { select: { id: true, name: true, direction: { select: { name: true } }, location: { select: { name: true } } } };

const groupView = (group) =>
  group && { id: group.id, name: group.name, direction: group.direction?.name ?? null, location: group.location.name };

/**
 * Only class of the reports module that talks to the database (DDD 8.2 R, Tabela 8-3).
 * It only READS the shared concepts Course, Enrollment, User and StudyGroup; it writes nothing.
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
   * ordered by last name and first name, each with their home group (or null).
   * @param {string} courseId
   * @returns {Promise<{ id: string, studentNumber: string | null, firstName: string, lastName: string,
   *   group: { id: string, name: string, direction: string | null, location: string } | null }[]>}
   */
  async findActiveStudents(courseId) {
    const enrollments = await this.#db.enrollment.findMany({
      where: { courseId, status: 'ACTIVE' },
      select: {
        student: { select: { id: true, studentNumber: true, firstName: true, lastName: true, homeGroup: GROUP } },
      },
      orderBy: [{ student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
    });
    return enrollments.map(({ student: { homeGroup, ...student } }) => ({ ...student, group: groupView(homeGroup) ?? null }));
  }

  /** @param {string[]} ids @returns {Promise<{ id: string, studentNumber: string | null, firstName: string, lastName: string }[]>} */
  findStudents(ids) {
    return this.#db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, studentNumber: true, firstName: true, lastName: true },
    });
  }

  /** @param {string[]} ids @returns {Promise<{ id: string, title: string | null, firstName: string, lastName: string }[]>} */
  findProfessors(ids) {
    return this.#db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, title: true, firstName: true, lastName: true, staffType: true },
    });
  }

  /** @param {string[]} ids @returns {Promise<{ id: string, name: string, direction: string | null, location: string }[]>} */
  async findGroups(ids) {
    return (await this.#db.studyGroup.findMany({ where: { id: { in: ids } }, ...GROUP })).map(groupView);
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
        professors: { select: { firstName: true, lastName: true, staffType: true }, orderBy: { lastName: 'asc' } },
        enrollments: { where: { status: 'ACTIVE' }, select: { studentId: true } },
      },
      orderBy: { code: 'asc' },
    });
    return courses.map(({ professors, enrollments, ...course }) => ({
      ...course,
      professors: professors.map(professorName),
      studentIds: enrollments.map((e) => e.studentId),
    }));
  }
}
