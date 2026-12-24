import { randomInt } from 'node:crypto';
import { StaffType, UserRole } from '@attendly/shared';
import {
  ForbiddenError,
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { CsvTable } from './CsvTable.js';
import { EMAIL_PATTERN, STUDENT_NUMBER_COLUMN, StudentCsvImporter } from './StudentCsvImporter.js';

/** No 0/O, 1/l/I: a temporary password is read out or copied by hand. */
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * The admin's user management: create (one by one or a CSV of students), edit, (de)activate,
 * reset password, unlock, unlink a Microsoft/Google account, reset a student's scan device.
 * Every change is in the audit log. Passwords and sessions go through AuthService, the device
 * through the attendance module's service (business → business), never around them.
 */
export class UserAdminService {
  static #PAGE_SIZE_MAX = 100;

  #users;
  #auth;
  #attendance;
  #audit;
  #importer;
  #mfa;
  #structure;
  #groupEnrollments;

  /**
   * @param {object} deps
   * @param {import('../../data/admin/AdminUserRepository.js').AdminUserRepository} deps.users
   * @param {import('../auth/AuthService.js').AuthService} deps.auth
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   * @param {import('../attendance/IAttendanceService.js').IAttendanceService} [deps.attendance]
   * @param {StudentCsvImporter} [deps.importer]
   * @param {import('../auth/MfaService.js').MfaService} [deps.mfa]
   * @param {import('../../data/admin/AdminStructureRepository.js').AdminStructureRepository} deps.structure
   * @param {import('./GroupEnrollmentService.js').GroupEnrollmentService} deps.groupEnrollments
   */
  constructor({ users, auth, audit, attendance = null, importer = new StudentCsvImporter(), mfa = null, structure, groupEnrollments }) {
    this.#users = users;
    this.#auth = auth;
    this.#attendance = attendance;
    this.#audit = audit;
    this.#importer = importer;
    this.#mfa = mfa;
    this.#structure = structure;
    this.#groupEnrollments = groupEnrollments;
  }

  async list({ search, role, active, page = 1, pageSize = 50 } = {}) {
    const take = Math.min(Math.max(1, pageSize), UserAdminService.#PAGE_SIZE_MAX);
    const { total, users } = await this.#users.search({
      search: search?.trim() || undefined,
      role,
      active,
      skip: (page - 1) * take,
      take,
    });
    return { total, page, pageSize: take, users };
  }

  async get(userId) {
    const user = await this.#users.findById(userId);
    if (!user) throw new NotFoundError('Përdoruesi nuk u gjet.');
    return user;
  }

  /**
   * Pre: the email (and student number) are not used yet; the home group or department exists.
   * Post: the user exists, and a student is enrolled in the courses of their home group. With `withPassword` they get a temporary password (returned once, to give
   * to the user) that must be changed at the first login; without it they log in with Microsoft/Google.
   * @returns {Promise<{user: object, temporaryPassword: string | null}>}
   */
  async create(actor, data, { withPassword = true } = {}) {
    const fields = this.#fieldsFor(data.role, data);
    await this.#checkReferences(fields);
    await this.#assertUnique(fields.email, fields.studentNumber);

    const temporaryPassword = withPassword ? this.#temporaryPassword() : null;
    const user = await this.#users.create({
      ...fields,
      role: data.role,
      passwordHash: temporaryPassword ? await this.#auth.hashPassword(temporaryPassword, fields) : null,
      mustChangePassword: Boolean(temporaryPassword),
    });
    await this.#groupEnrollments.updateStudents(user.role === UserRole.STUDENT ? [user.id] : []);
    await this.#record(actor, AuditAction.USER_CREATED, user.id, { email: user.email, role: user.role });
    return { user, temporaryPassword };
  }

  /**
   * Imports students from a CSV, all or nothing: if any row has a problem nothing is created and
   * every problem is returned with its line number. A group is given by name, with its location or year
   * when several have that name.
   * @returns {Promise<{created: number, errors: {line: number, message: string}[],
   *   credentials: {email: string, temporaryPassword: string}[]}>}
   */
  async importStudents(actor, csvText, { withPasswords = false } = {}) {
    const { students, errors } = this.#importer.read(csvText);

    const existing = await this.#users.findExisting({
      emails: students.map((s) => s.data.email),
      studentNumbers: students.map((s) => s.data.studentNumber),
    });
    const takenEmails = new Set(existing.map((u) => u.email));
    const takenNumbers = new Set(existing.map((u) => u.studentNumber).filter(Boolean));
    for (const { line, data } of students) {
      if (takenEmails.has(data.email)) errors.push({ line, message: `${data.email} ekziston tashmë` });
      if (takenNumbers.has(data.studentNumber)) errors.push({ line, message: `numri ${data.studentNumber} ekziston tashmë` });
    }
    const groupIds = await this.#findGroups(students, errors);
    if (errors.length > 0) {
      return { created: 0, errors: errors.sort((a, b) => a.line - b.line), credentials: [] };
    }

    const credentials = [];
    const rows = [];
    for (const { line, data } of students) {
      const student = this.#withHomeGroup(data, groupIds.get(line) ?? null);
      const temporaryPassword = withPasswords ? this.#temporaryPassword() : null;
      if (temporaryPassword) credentials.push({ email: student.email, temporaryPassword });
      rows.push({
        ...student,
        role: UserRole.STUDENT,
        passwordHash: temporaryPassword ? await this.#auth.hashPassword(temporaryPassword, student) : null,
        mustChangePassword: Boolean(temporaryPassword),
      });
    }
    const created = await this.#users.createMany(rows);
    await this.#groupEnrollments.updateStudents(created.filter((user) => user.homeGroupId).map((user) => user.id));
    await this.#record(actor, AuditAction.USERS_IMPORTED, null, { count: created.length, withPasswords });
    return { created: created.length, errors: [], credentials };
  }

  /**
   * Changes name, email and role-specific fields. The role itself cannot change (it decides the data).
   * With a new home group a student leaves the old group's courses and joins the new group's.
   */
  async update(actor, userId, data) {
    const user = await this.get(userId);
    const fields = this.#fieldsFor(user.role, { ...user, ...data });
    await this.#checkReferences(fields);
    await this.#assertUnique(fields.email, fields.studentNumber, userId);
    const updated = await this.#users.update(userId, fields);
    if (user.role === UserRole.STUDENT) await this.#groupEnrollments.updateStudents([userId]);
    await this.#record(actor, AuditAction.USER_UPDATED, userId, { before: this.#summary(user), after: this.#summary(updated) });
    return updated;
  }

  /**
   * Marks the students of a CSV (one column: student numbers) as behind on payment, or removes the mark. Students
   * who are not in the file stay as they are. All or nothing: an unknown number stops everything.
   * With `preview` nothing is saved, so the admin first sees how many students will change.
   * @returns {Promise<{changed: number, unchanged: number, errors: {line: number, message: string}[]}>}
   */
  async importPaymentMarks(actor, csvText, { overdue, preview }) {
    const rows = CsvTable.read(csvText, { studentNumber: STUDENT_NUMBER_COLUMN });
    if (!CsvTable.has(rows, 'studentNumber')) throw new InvalidInputError('Mungon kolona "numri i studentit".');

    const students = await this.#users.findStudentsByNumber(rows.map(({ values }) => values.studentNumber));
    const known = new Set(students.map((s) => s.studentNumber));
    const errors = rows
      .filter(({ values }) => !known.has(values.studentNumber))
      .map(({ line, values: { studentNumber } }) => ({
        line,
        message: studentNumber ? `studenti me numrin ${studentNumber} nuk ekziston` : 'mungon numri i studentit',
      }));
    if (errors.length > 0) return { changed: 0, unchanged: 0, errors };

    const toChange = students.filter((s) => s.paymentOverdue !== overdue).map((s) => s.id);
    const changed = preview ? toChange.length : await this.#users.setPaymentOverdue(toChange, overdue);
    if (!preview && changed > 0) await this.#record(actor, AuditAction.PAYMENT_MARKED, null, { count: changed, overdue });
    return { changed, unchanged: students.length - changed, errors: [] };
  }

  /** Deactivated users cannot log in or scan, and are logged out everywhere at once. */
  async setActive(actor, userId, active) {
    const user = await this.get(userId);
    if (!active && userId === actor.id) throw new ForbiddenError('Nuk mund ta çaktivizoni llogarinë tuaj.');
    if (user.isActive === active) return user;
    const updated = await this.#users.update(userId, { isActive: active });
    if (!active) await this.#auth.revokeAllSessions(userId);
    await this.#record(actor, active ? AuditAction.USER_ACTIVATED : AuditAction.USER_DEACTIVATED, userId);
    return updated;
  }

  /** @returns {Promise<{temporaryPassword: string}>} shown once to the admin; the user must change it */
  async resetPassword(actor, userId) {
    await this.get(userId);
    const temporaryPassword = this.#temporaryPassword();
    await this.#auth.setTemporaryPassword(userId, temporaryPassword);
    await this.#record(actor, AuditAction.USER_PASSWORD_RESET, userId);
    return { temporaryPassword };
  }

  async unlock(actor, userId) {
    await this.get(userId);
    const updated = await this.#users.update(userId, { lockedUntil: null, failedLoginAttempts: 0 });
    await this.#record(actor, AuditAction.USER_UNLOCKED, userId);
    return updated;
  }

  /** E.g. the student's Microsoft account was replaced: the next Microsoft login links again by email. */
  async unlinkIdentity(actor, userId, provider) {
    await this.get(userId);
    if (!(await this.#users.deleteIdentity(userId, provider))) {
      throw new InvalidStateError('Kjo llogari e jashtme nuk është e lidhur.');
    }
    await this.#auth.revokeAllSessions(userId);
    await this.#record(actor, AuditAction.USER_IDENTITY_UNLINKED, userId, { provider });
    return this.get(userId);
  }

  /** The student has a new phone: the next scan registers it (anti-fraud device binding). */
  async resetDevice(actor, userId) {
    const user = await this.get(userId);
    if (user.role !== UserRole.STUDENT) throw new InvalidInputError('Vetëm studentët kanë pajisje skanimi.');
    if (!(await this.#attendance.resetDevice(userId))) {
      throw new InvalidStateError('Studenti nuk ka pajisje të regjistruar.');
    }
    await this.#record(actor, AuditAction.USER_DEVICE_RESET, userId);
    return user;
  }

  /** The professor/admin lost the phone with the authenticator app: 2FA is off (set up again if required). */
  async resetMfa(actor, userId) {
    const user = await this.get(userId);
    if (!user.totpEnabled) throw new InvalidStateError('Ky përdorues nuk ka 2FA aktive.');
    await this.#mfa.reset(userId);
    await this.#auth.revokeAllSessions(userId);
    await this.#record(actor, AuditAction.USER_MFA_RESET, userId);
    return this.get(userId);
  }

  // ---------- helpers ----------

  /** The fields that belong to the role; the others are cleared. */
  #fieldsFor(role, data) {
    if (!Object.values(UserRole).includes(role)) throw new InvalidInputError('Roli nuk është i vlefshëm.');
    const email = data.email?.trim().toLowerCase();
    if (!email || !EMAIL_PATTERN.test(email)) throw new InvalidInputError('Email-i nuk është i vlefshëm.');
    if (!data.firstName?.trim() || !data.lastName?.trim()) throw new InvalidInputError('Emri dhe mbiemri janë të detyrueshëm.');

    const student = role === UserRole.STUDENT;
    const professor = role === UserRole.PROFESSOR;
    if (student && !data.studentNumber?.trim()) throw new InvalidInputError('Studenti duhet të ketë numër studenti.');
    const departmentId = (professor && data.departmentId) || null;
    const fields = {
      firstName: data.firstName.trim(),
      lastName: data.lastName.trim(),
      email,
      studentNumber: student ? data.studentNumber.trim() : null,
      program: student ? data.program?.trim() || null : null,
      yearOfStudy: student ? data.yearOfStudy ?? null : null,
      paymentOverdue: student && Boolean(data.paymentOverdue),
      staffType: (professor && data.staffType) || StaffType.PROFESSOR,
      title: professor ? data.title?.trim() || null : null,
      departmentId,
      department: professor && !departmentId ? data.department?.trim() || null : null, // the text from before the list
    };
    return this.#withHomeGroup(fields, (student && data.homeGroupId) || null);
  }

  /** The group already has a direction and a year, so the program and year typed as text go. */
  #withHomeGroup(fields, homeGroupId) {
    return homeGroupId ? { ...fields, homeGroupId, program: null, yearOfStudy: null } : { ...fields, homeGroupId: null };
  }

  async #checkReferences({ homeGroupId, departmentId }) {
    if (homeGroupId && !(await this.#structure.findGroup(homeGroupId))) throw new InvalidInputError('Grupi nuk ekziston.');
    if (departmentId && !(await this.#structure.findDepartment(departmentId))) {
      throw new InvalidInputError('Departamenti nuk ekziston.');
    }
  }

  /**
   * The group of each CSV row, by line. An unknown name, or one that fits several groups, is added to `errors`.
   * @returns {Promise<Map<number, string>>} line → group id
   */
  async #findGroups(students, errors) {
    const rows = students.filter(({ group }) => group);
    const found = new Map();
    if (rows.length === 0) return found;
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const groups = await this.#structure.findGroupsByNames([...new Set(rows.map(({ group }) => group.name))]);
    for (const { line, group } of rows) {
      const matches = groups.filter(
        (g) =>
          same(g.name, group.name) &&
          (!group.location || same(g.location.name, group.location)) &&
          (!group.year || g.studyYear.number === group.year),
      );
      if (matches.length === 1) {
        found.set(line, matches[0].id);
        continue;
      }
      const where = [group.location, group.year && `viti ${group.year}`].filter(Boolean).join(', ');
      errors.push({
        line,
        message:
          matches.length === 0
            ? `grupi ${group.name}${where && ` (${where})`} nuk ekziston`
            : `ka disa grupe ${group.name}: plotësoni kolonën "lokacioni" ose "viti"`,
      });
    }
    return found;
  }

  async #assertUnique(email, studentNumber, exceptUserId = null) {
    const existing = await this.#users.findExisting({ emails: [email], studentNumbers: studentNumber ? [studentNumber] : [] });
    const other = existing.find((user) => user.id !== exceptUserId);
    if (!other) return;
    if (other.email === email) throw new InvalidStateError(`Email-i ${email} përdoret nga një llogari tjetër.`);
    throw new InvalidStateError(`Numri i studentit ${studentNumber} përdoret nga një llogari tjetër.`);
  }

  #temporaryPassword() {
    return Array.from({ length: 12 }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]).join('');
  }

  #summary({ firstName, lastName, email, studentNumber, program, yearOfStudy, homeGroup, paymentOverdue, staffType, title, department, departmentOf }) {
    return {
      firstName,
      lastName,
      email,
      studentNumber,
      program,
      yearOfStudy,
      homeGroup: homeGroup?.name ?? null,
      paymentOverdue,
      staffType,
      title,
      department: departmentOf?.name ?? department,
    };
  }

  #record(actor, action, userId, details = null) {
    return this.#audit.record({
      action,
      actorId: actor.id,
      entityType: userId ? 'User' : null,
      entityId: userId,
      details,
      ip: actor.ip ?? null,
    });
  }
}
