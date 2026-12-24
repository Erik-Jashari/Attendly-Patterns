import {
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { CsvTable } from './CsvTable.js';

const ENROLLMENT_COLUMNS = {
  email: ['email', 'e-mail', 'email-i'],
  studentNumber: ['studentNumber', 'student number', 'id', 'nr. studentit', 'numri i studentit', 'nrstudentit'],
};

/** An exercise course is named after its lecture: DSS301 → DSS301U, "… (ushtrime)". */
const EXERCISE_CODE_SUFFIX = 'U';
const EXERCISE_NAME_SUFFIX = ' (ushtrime)';

/** Courses (settings, professors, semester, groups) and who is enrolled in them. */
export class CourseAdminService {
  #courses;
  #campus;
  #structure;
  #groupEnrollments;
  #audit;

  /**
   * @param {object} deps
   * @param {import('../../data/admin/AdminCourseRepository.js').AdminCourseRepository} deps.courses
   * @param {import('../../data/admin/AdminCampusRepository.js').AdminCampusRepository} deps.campus
   * @param {import('../../data/admin/AdminStructureRepository.js').AdminStructureRepository} deps.structure
   * @param {import('./GroupEnrollmentService.js').GroupEnrollmentService} deps.groupEnrollments
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   */
  constructor({ courses, campus, structure, groupEnrollments, audit }) {
    this.#courses = courses;
    this.#campus = campus;
    this.#structure = structure;
    this.#groupEnrollments = groupEnrollments;
    this.#audit = audit;
  }

  list() {
    return this.#courses.list();
  }

  async get(courseId) {
    const course = await this.#courses.findById(courseId);
    if (!course) throw new NotFoundError('Lënda nuk u gjet.');
    return course;
  }

  /**
   * Pre: unique code, existing semester, every professorId is a professor, every group exists.
   * Post: the course exists and the students of its groups are enrolled. `withExercises` also creates the
   * exercise course: its own sessions and absences, the same settings, professors and groups, and no credits
   * (they belong to the lecture).
   * @returns the course (the lecture)
   */
  async create(actor, { professorIds = [], groupIds = [], withExercises = false, ...data }) {
    const fields = this.#fields(data);
    const rows = [fields];
    if (withExercises) {
      rows.push({ ...fields, code: fields.code + EXERCISE_CODE_SUFFIX, name: fields.name + EXERCISE_NAME_SUFFIX, credits: 0 });
    }
    for (const { code } of rows) {
      if (await this.#courses.findByCode(code)) throw new InvalidStateError(`Lënda ${code} ekziston tashmë.`);
    }
    await this.#checkReferences(fields.semesterId, professorIds, groupIds);
    const courses = await this.#courses.createAll(rows, professorIds, groupIds);
    for (const course of courses) {
      await this.#groupEnrollments.updateCourse(course.id);
      await this.#record(actor, AuditAction.COURSE_CREATED, course.id, { code: course.code, groupIds });
    }
    return this.get(courses[0].id); // with the number of students just enrolled
  }

  /** New `groupIds` also change who is enrolled (GroupEnrollmentService). */
  async update(actor, courseId, { professorIds, groupIds, ...data }) {
    const current = await this.get(courseId);
    const fields = this.#fields({ ...this.#editable(current), ...data });
    const sameCode = await this.#courses.findByCode(fields.code);
    if (sameCode && sameCode.id !== courseId) throw new InvalidStateError(`Lënda ${fields.code} ekziston tashmë.`);
    await this.#checkReferences(fields.semesterId, professorIds ?? [], groupIds ?? []);
    const course = await this.#courses.update(courseId, fields, professorIds, groupIds);
    if (groupIds) await this.#groupEnrollments.updateCourse(courseId);
    await this.#record(actor, AuditAction.COURSE_UPDATED, courseId, {
      before: { ...this.#editable(current), ...(groupIds && { groupIds: current.groups.map(({ id }) => id) }) },
      after: { ...fields, ...(groupIds && { groupIds }) },
    });
    return groupIds ? this.get(courseId) : course;
  }

  async listEnrollments(courseId) {
    await this.get(courseId);
    return this.#courses.listEnrollments(courseId);
  }

  /**
   * Enrolls students given by email or student number (as typed or pasted by the admin).
   * All or nothing: unknown identifiers are reported and nobody is enrolled.
   * @returns {Promise<{enrolled: number, errors: {line?: number, message: string}[]}>}
   */
  async enroll(actor, courseId, identifiers) {
    await this.get(courseId);
    const entries = identifiers.map((value, i) => ({ line: i + 1, value: value.trim() })).filter((e) => e.value);
    return this.#enrollEntries(actor, courseId, entries);
  }

  /** The same from a CSV with a column "email" or "numri i studentit". */
  async importEnrollments(actor, courseId, csvText) {
    await this.get(courseId);
    const rows = CsvTable.read(csvText, ENROLLMENT_COLUMNS);
    if (!CsvTable.has(rows, 'email') && !CsvTable.has(rows, 'studentNumber')) {
      throw new InvalidInputError('Skedari duhet të ketë kolonën "email" ose "numri i studentit".');
    }
    const entries = rows.map(({ line, values }) => ({ line, value: (values.email || values.studentNumber || '').trim() }));
    return this.#enrollEntries(actor, courseId, entries);
  }

  async drop(actor, courseId, studentId) {
    if (!(await this.#courses.drop(courseId, studentId))) {
      throw new NotFoundError('Studenti nuk është i regjistruar në këtë lëndë.');
    }
    await this.#record(actor, AuditAction.STUDENT_DROPPED, courseId, { studentId });
  }

  async #enrollEntries(actor, courseId, entries) {
    if (entries.length === 0) throw new InvalidInputError('Shkruani së paku një email ose numër studenti.');
    const values = entries.map((e) => e.value);
    const students = await this.#courses.findStudents({
      emails: values.filter((v) => v.includes('@')).map((v) => v.toLowerCase()),
      studentNumbers: values.filter((v) => !v.includes('@')),
    });

    const errors = [];
    const ids = new Set();
    for (const { line, value } of entries) {
      const student = students.find((s) => s.email === value.toLowerCase() || s.studentNumber === value);
      if (!student) errors.push({ line, message: `${value}: nuk ka student me këtë email ose numër` });
      else if (!student.isActive) errors.push({ line, message: `${value}: llogaria është e çaktivizuar` });
      else ids.add(student.id);
    }
    if (errors.length > 0) return { enrolled: 0, errors };

    await this.#courses.enroll(courseId, [...ids]);
    await this.#record(actor, AuditAction.STUDENTS_ENROLLED, courseId, { count: ids.size });
    return { enrolled: ids.size, errors: [] };
  }

  #fields(data) {
    const code = data.code?.trim().toUpperCase();
    if (!code || !data.name?.trim()) throw new InvalidInputError('Kodi dhe emri i lëndës janë të detyrueshëm.');
    const positive = (value, name, max) => {
      if (!Number.isInteger(value) || value < 0 || value > max) throw new InvalidInputError(`${name} nuk është i vlefshëm.`);
      return value;
    };
    return {
      code,
      name: data.name.trim(),
      credits: positive(data.credits, 'Kreditet', 60),
      maxAbsences: positive(data.maxAbsences, 'Numri i mungesave', 100),
      justificationDeadlineDays: positive(data.justificationDeadlineDays ?? 7, 'Afati i arsyetimit', 60),
      lateAfterMinutes: positive(data.lateAfterMinutes ?? 15, 'Vonesa', 180),
      requireLocation: Boolean(data.requireLocation),
      semesterId: data.semesterId || null,
    };
  }

  #editable(course) {
    const { code, name, credits, maxAbsences, justificationDeadlineDays, lateAfterMinutes, requireLocation } = course;
    return { code, name, credits, maxAbsences, justificationDeadlineDays, lateAfterMinutes, requireLocation, semesterId: course.semester?.id ?? null };
  }

  async #checkReferences(semesterId, professorIds, groupIds) {
    if (semesterId && !(await this.#campus.findSemester(semesterId))) throw new InvalidInputError('Semestri nuk ekziston.');
    const unique = [...new Set(professorIds)];
    if (unique.length !== professorIds.length) throw new InvalidInputError('Një profesor është zgjedhur dy herë.');
    if (unique.length > 0 && (await this.#courses.countProfessors(unique)) !== unique.length) {
      throw new InvalidInputError('Një nga profesorët e zgjedhur nuk është profesor.');
    }
    if (new Set(groupIds).size !== groupIds.length) throw new InvalidInputError('Një grup është zgjedhur dy herë.');
    if (groupIds.length > 0 && (await this.#structure.countGroups(groupIds)) !== groupIds.length) {
      throw new InvalidInputError('Një nga grupet e zgjedhura nuk ekziston.');
    }
  }

  #record(actor, action, courseId, details) {
    return this.#audit.record({ action, actorId: actor.id, entityType: 'Course', entityId: courseId, details, ip: actor.ip });
  }
}
