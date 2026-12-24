import { professorName } from '@attendly/shared';
import { Database } from '../../common/database/prisma.client.js';

const GROUP = { select: { id: true, name: true, direction: { select: { name: true } }, location: { select: { name: true } } } };

const groupView = (group) =>
  group && { id: group.id, name: group.name, direction: group.direction?.name ?? null, location: group.location.name };

/**
 * Only class of the reports module that talks to the database (DDD 8.2 R, Tabela 8-3).
 * It READS the shared concepts Course, Enrollment, User and StudyGroup; the only thing it writes is
 * Enrollment.overLimitNotifiedAt.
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
   * @returns {Promise<{ id: string, code: string, name: string } | null>}
   */
  findCourse(courseId) {
    return this.#db.course.findUnique({
      where: { id: courseId },
      select: { id: true, code: true, name: true },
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
   * @returns {Promise<{ id: string, code: string, name: string }[]>}
   */
  findCoursesByIds(ids) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.#db.course.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, name: true },
    });
  }

  /** @returns {Promise<string | null>} */
  async findHomeGroupId(studentId) {
    const student = await this.#db.user.findUnique({ where: { id: studentId }, select: { homeGroupId: true } });
    return student?.homeGroupId ?? null;
  }

  // ---------- "the professor was told that the student is over the limit" ----------

  /** In one UPDATE, so two sessions that close together report a student once. @returns {Promise<boolean>} false = told before */
  async claimOverLimitNotice(courseId, studentId, now) {
    const { count } = await this.#db.enrollment.updateMany({
      where: { courseId, studentId, overLimitNotifiedAt: null },
      data: { overLimitNotifiedAt: now },
    });
    return count === 1;
  }

  async clearOverLimitNotices(courseId, studentIds) {
    await this.#db.enrollment.updateMany({
      where: { courseId, studentId: { in: studentIds }, overLimitNotifiedAt: { not: null } },
      data: { overLimitNotifiedAt: null },
    });
  }

  /**
   * Every course with its professors and its ACTIVE students with their home groups, in one query,
   * ordered by code (the admin's university overview).
   * @returns {Promise<{ id: string, code: string, name: string,
   *   professors: string[], students: { id: string, groupId: string | null }[] }[]>}
   */
  async findAllCoursesWithStudents() {
    const courses = await this.#db.course.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        professors: { select: { firstName: true, lastName: true, staffType: true }, orderBy: { lastName: 'asc' } },
        enrollments: { where: { status: 'ACTIVE' }, select: { studentId: true, student: { select: { homeGroupId: true } } } },
      },
      orderBy: { code: 'asc' },
    });
    return courses.map(({ professors, enrollments, ...course }) => ({
      ...course,
      professors: professors.map(professorName),
      students: enrollments.map(({ studentId, student }) => ({ id: studentId, groupId: student.homeGroupId })),
    }));
  }
}
