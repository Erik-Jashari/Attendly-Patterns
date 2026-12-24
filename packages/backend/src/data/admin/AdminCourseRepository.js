import { Database } from '../../common/database/prisma.client.js';

const COURSE_FIELDS = {
  id: true,
  code: true,
  name: true,
  credits: true,
  maxAbsences: true,
  justificationDeadlineDays: true,
  lateAfterMinutes: true,
  requireLocation: true,
  semester: { select: { id: true, name: true } },
  professors: { select: { id: true, firstName: true, lastName: true, title: true, staffType: true }, orderBy: { lastName: 'asc' } },
  groups: { select: { group: { select: { id: true, name: true } } }, orderBy: { group: { name: 'asc' } } },
  _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } },
};

const STUDENT_FIELDS = { id: true, firstName: true, lastName: true, email: true, studentNumber: true, isActive: true };

function toView({ _count, groups, ...course }) {
  return { ...course, groups: groups.map(({ group }) => group), enrolledCount: _count.enrollments };
}

/** Courses, their professors and their enrollments, as the admin manages them. */
export class AdminCourseRepository {
  async list() {
    const courses = await Database.getClient().course.findMany({ select: COURSE_FIELDS, orderBy: { code: 'asc' } });
    return courses.map(toView);
  }

  async findById(id) {
    const course = await Database.getClient().course.findUnique({ where: { id }, select: COURSE_FIELDS });
    return course && toView(course);
  }

  findByCode(code) {
    return Database.getClient().course.findUnique({ where: { code }, select: { id: true } });
  }

  /** All or nothing, e.g. a course together with its exercises. Every course gets the same professors and groups. */
  async createAll(rows, professorIds, groupIds) {
    const db = Database.getClient();
    const courses = await db.$transaction(
      rows.map((data) =>
        db.course.create({
          data: {
            ...data,
            professors: { connect: professorIds.map((id) => ({ id })) },
            groups: { create: groupIds.map((groupId) => ({ groupId })) },
          },
          select: COURSE_FIELDS,
        }),
      ),
    );
    return courses.map(toView);
  }

  /** `professorIds` and `groupIds` each replace the whole list when given. */
  async update(id, data, professorIds, groupIds) {
    const professors = professorIds ? { set: professorIds.map((pid) => ({ id: pid })) } : undefined;
    const groups = groupIds && {
      deleteMany: { groupId: { notIn: groupIds } },
      createMany: { data: groupIds.map((groupId) => ({ groupId })), skipDuplicates: true },
    };
    const course = await Database.getClient().course.update({
      where: { id },
      data: { ...data, professors, groups },
      select: COURSE_FIELDS,
    });
    return toView(course);
  }

  /** @returns {Promise<number>} how many of these ids are professors */
  countProfessors(ids) {
    return Database.getClient().user.count({ where: { id: { in: ids }, role: 'PROFESSOR' } });
  }

  listEnrollments(courseId) {
    return Database.getClient().enrollment.findMany({
      where: { courseId },
      select: { status: true, source: true, enrolledAt: true, student: { select: STUDENT_FIELDS } },
      orderBy: [{ student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
    });
  }

  /** Students found by id, email or student number. */
  findStudents({ ids = [], emails = [], studentNumbers = [] }) {
    return Database.getClient().user.findMany({
      where: {
        role: 'STUDENT',
        OR: [{ id: { in: ids } }, { email: { in: emails } }, { studentNumber: { in: studentNumbers } }],
      },
      select: STUDENT_FIELDS,
    });
  }

  /** Enrolls (or re-enrolls dropped) students by hand; all or nothing. Who is already enrolled stays as they are. */
  async enroll(courseId, studentIds) {
    const db = Database.getClient();
    await db.$transaction([
      db.enrollment.updateMany({
        where: { courseId, studentId: { in: studentIds }, status: 'DROPPED' },
        data: { status: 'ACTIVE', source: 'MANUAL' },
      }),
      db.enrollment.createMany({ data: studentIds.map((studentId) => ({ studentId, courseId })), skipDuplicates: true }),
    ]);
  }

  // ---------- enrollments that follow the home group (GroupEnrollmentService) ----------

  /**
   * The courses students should have because of their home group, of these students or for this course.
   * @param {{studentIds?: string[], courseId?: string}} scope
   * @returns {Promise<{studentId: string, courseId: string}[]>}
   */
  async findGroupCourses({ studentIds, courseId }) {
    const courses = { courseId };
    const students = await Database.getClient().user.findMany({
      where: { id: studentIds && { in: studentIds }, role: 'STUDENT', homeGroup: { courses: { some: courses } } },
      select: { id: true, homeGroup: { select: { courses: { where: courses, select: { courseId: true } } } } },
    });
    return students.flatMap(({ id, homeGroup }) => homeGroup.courses.map((c) => ({ studentId: id, courseId: c.courseId })));
  }

  /** The enrollments of these students or of this course, also the dropped ones. */
  findEnrollments({ studentIds, courseId }) {
    return Database.getClient().enrollment.findMany({
      where: { studentId: studentIds && { in: studentIds }, courseId },
      select: { studentId: true, courseId: true, status: true, source: true },
    });
  }

  /** All or nothing. Changes only enrollments that came from a group. */
  async applyGroupEnrollments({ enroll, drop }) {
    const db = Database.getClient();
    /** One update per course, so moving a whole group stays a few queries. */
    const setStatus = (pairs, status) =>
      [...new Set(pairs.map((pair) => pair.courseId))].map((courseId) => {
        const studentIds = pairs.filter((pair) => pair.courseId === courseId).map((pair) => pair.studentId);
        return db.enrollment.updateMany({ where: { courseId, studentId: { in: studentIds }, source: 'GROUP' }, data: { status } });
      });
    await db.$transaction([
      ...setStatus(drop, 'DROPPED'),
      ...setStatus(enroll, 'ACTIVE'),
      db.enrollment.createMany({
        data: enroll.map(({ studentId, courseId }) => ({ studentId, courseId, source: 'GROUP' })),
        skipDuplicates: true,
      }),
    ]);
  }

  /**
   * Marks the enrollment DROPPED (kept, so the attendance history stays), by hand: the home group does not
   * enroll the student again. @returns {Promise<boolean>}
   */
  async drop(courseId, studentId) {
    const { count } = await Database.getClient().enrollment.updateMany({
      where: { courseId, studentId, status: 'ACTIVE' },
      data: { status: 'DROPPED', source: 'MANUAL' },
    });
    return count > 0;
  }
}
