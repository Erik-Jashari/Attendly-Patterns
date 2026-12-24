/**
 * Keeps the enrollments equal to the courses of each student's home group. It touches only enrollments
 * that came from a group (source GROUP). Whatever an admin did by hand stays: a course added by hand,
 * and also a student taken out of one of the group's courses.
 */
export class GroupEnrollmentService {
  #courses;

  /**
   * @param {object} deps
   * @param {import('../../data/admin/AdminCourseRepository.js').AdminCourseRepository} deps.courses
   */
  constructor({ courses }) {
    this.#courses = courses;
  }

  /** After the home group of these students was set or changed. */
  async updateStudents(studentIds) {
    if (studentIds.length > 0) await this.#update({ studentIds });
  }

  /** After the groups of this course changed. */
  updateCourse(courseId) {
    return this.#update({ courseId });
  }

  async #update(scope) {
    const [wanted, current] = await Promise.all([
      this.#courses.findGroupCourses(scope),
      this.#courses.findEnrollments(scope),
    ]);
    const key = ({ studentId, courseId }) => `${studentId}/${courseId}`;
    const wantedKeys = new Set(wanted.map(key));
    const currentByKey = new Map(current.map((enrollment) => [key(enrollment), enrollment]));

    const enroll = wanted.filter((pair) => {
      const enrollment = currentByKey.get(key(pair));
      return !enrollment || (enrollment.source === 'GROUP' && enrollment.status !== 'ACTIVE');
    });
    const drop = current.filter(
      (enrollment) => enrollment.source === 'GROUP' && enrollment.status === 'ACTIVE' && !wantedKeys.has(key(enrollment)),
    );
    if (enroll.length > 0 || drop.length > 0) await this.#courses.applyGroupEnrollments({ enroll, drop });
  }
}
