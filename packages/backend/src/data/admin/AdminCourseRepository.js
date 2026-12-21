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
  professors: { select: { id: true, firstName: true, lastName: true, title: true }, orderBy: { lastName: 'asc' } },
  _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } },
};

const STUDENT_FIELDS = { id: true, firstName: true, lastName: true, email: true, studentNumber: true, isActive: true };

function toView({ _count, ...course }) {
  return { ...course, enrolledCount: _count.enrollments };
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

  async create(data, professorIds) {
    const course = await Database.getClient().course.create({
      data: { ...data, professors: { connect: professorIds.map((id) => ({ id })) } },
      select: COURSE_FIELDS,
    });
    return toView(course);
  }

  /** `professorIds` replaces the whole list when given. */
  async update(id, data, professorIds) {
    const professors = professorIds ? { set: professorIds.map((pid) => ({ id: pid })) } : undefined;
    const course = await Database.getClient().course.update({
      where: { id },
      data: { ...data, professors },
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
      select: { status: true, enrolledAt: true, student: { select: STUDENT_FIELDS } },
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

  /** Enrolls (or re-enrolls a dropped) student; all or nothing. */
  async enroll(courseId, studentIds) {
    const db = Database.getClient();
    await db.$transaction(
      studentIds.map((studentId) =>
        db.enrollment.upsert({
          where: { studentId_courseId: { studentId, courseId } },
          create: { studentId, courseId },
          update: { status: 'ACTIVE' },
        }),
      ),
    );
  }

  /** Marks the enrollment DROPPED (kept, so the attendance history stays). @returns {Promise<boolean>} */
  async drop(courseId, studentId) {
    const { count } = await Database.getClient().enrollment.updateMany({
      where: { courseId, studentId, status: 'ACTIVE' },
      data: { status: 'DROPPED' },
    });
    return count > 0;
  }
}
