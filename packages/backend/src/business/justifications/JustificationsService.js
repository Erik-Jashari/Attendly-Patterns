import {
  AttendanceStatus,
  JUSTIFICATION_REASON_MAX,
  JUSTIFICATION_REASON_MIN,
  JustificationStatus,
  UserRole,
} from '@attendly/shared';
import {
  ForbiddenError,
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { IJustificationsService } from './IJustificationsService.js';
import { Justification } from './Justification.js';
import { JustificationDocument } from './JustificationDocument.js';

const COMMENT_MIN = 3;
const COMMENT_MAX = 500;

/**
 * The justifications module: a student excuses an absence (within the course's deadline, with an
 * optional document); a professor of the student's home group (CourseTeaching) approves it (the absence becomes EXCUSED through
 * the attendance module) or rejects it with a comment. Observers are told about both events.
 *
 * Other modules are reached only through their services:
 *  - attendance: getRecord, getStudentRecords, markExcused
 *  - sessions:   getSession (date of the absence), getTeaching (who teaches the student's group)
 */
export class JustificationsService extends IJustificationsService {
  #repository;
  #attendance;
  #sessions;
  #audit;
  #now;
  /** @type {import('./JustificationObserver.js').JustificationObserver[]} */
  #observers = [];

  /**
   * @param {object} deps
   * @param {import('../../data/justifications/JustificationsRepository.js').JustificationsRepository} deps.repository
   * @param {import('../attendance/IAttendanceService.js').IAttendanceService} deps.attendance
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {import('../audit/AuditService.js').AuditService} [deps.audit]
   * @param {() => Date} [deps.now]
   */
  constructor({ repository, attendance, sessions, audit = null, now = () => new Date() }) {
    super();
    this.#repository = repository;
    this.#attendance = attendance;
    this.#sessions = sessions;
    this.#audit = audit;
    this.#now = now;
  }

  addObserver(observer) {
    if (typeof observer?.onSubmitted !== 'function' || typeof observer?.onDecided !== 'function') {
      throw new InvalidInputError('Vëzhguesi duhet të ketë onSubmitted dhe onDecided.');
    }
    if (!this.#observers.includes(observer)) this.#observers.push(observer);
  }

  /**
   * Pre: the record is the student's own and ABSENT, the deadline (session date +
   * Course.justificationDeadlineDays, end of that day) has not passed, the record has no
   * justification yet, the reason has 10–1000 characters, and the document (if any) is a
   * PDF/JPG/PNG of at most 5 MB.
   * Post: one PENDING justification; the observers are told (onSubmitted).
   */
  async submit(studentId, { recordId, reason }, upload = null) {
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length < JUSTIFICATION_REASON_MIN || text.length > JUSTIFICATION_REASON_MAX) {
      throw new InvalidInputError(
        `Shkruani arsyen (${JUSTIFICATION_REASON_MIN}–${JUSTIFICATION_REASON_MAX} shkronja).`,
      );
    }
    const document = upload ? JustificationDocument.fromUpload(upload) : null;

    const record = await this.#attendance.getRecord(recordId).catch((err) => {
      if (err.name === 'NotFoundError') return null;
      throw err;
    });
    // Someone else's record is reported as missing, so ids of other students reveal nothing.
    if (!record || record.studentId !== studentId) throw new NotFoundError('Mungesa nuk u gjet.');
    if (record.status !== AttendanceStatus.ABSENT) {
      throw new InvalidStateError('Vetëm një mungesë e paarsyetuar mund të arsyetohet.');
    }

    const session = await this.#sessions.getSession(record.sessionId);
    const course = await this.#repository.findCourse(session.courseId);
    const deadline = Justification.deadline(session.date, course.justificationDeadlineDays);
    if (this.#now() >= deadline) {
      throw new InvalidStateError(
        `Afati për arsyetim (${course.justificationDeadlineDays} ditë pas seancës) ka kaluar.`,
      );
    }

    const teaching = await this.#sessions.getTeaching(session.courseId);
    const row = await this.#repository.create({
      recordId,
      studentId,
      courseId: session.courseId,
      sessionId: session.id,
      reason: text,
      documentName: document?.name ?? null,
      documentType: document?.type ?? null,
      documentData: document?.data ?? null,
    });
    if (!row) throw new InvalidStateError('Kjo mungesë është arsyetuar tashmë.');

    const justification = Justification.fromRecord({ ...row, session: JustificationsService.#when(session) });
    await this.#record({ id: studentId }, AuditAction.JUSTIFICATION_SUBMITTED, justification.id, {
      recordId,
      hasDocument: Boolean(document),
    });
    await this.#notify('onSubmitted', justification, teaching.professorsOf(homeGroupId(row)));
    return justification;
  }

  async getMyAbsences(studentId) {
    const records = await this.#attendance.getStudentRecords(studentId);
    const justifications = new Map(
      (await this.#repository.findByStudent(studentId)).map((row) => [row.recordId, row]),
    );
    const relevant = records.filter(
      (r) => r.status === AttendanceStatus.ABSENT || r.status === AttendanceStatus.EXCUSED || justifications.has(r.id),
    );
    const sessions = await this.#sessionsById(relevant.map((r) => r.sessionId));
    const courses = new Map(
      (await this.#repository.findCourses([...new Set([...sessions.values()].map((s) => s.courseId))])).map((c) => [c.id, c]),
    );
    const now = this.#now();

    return relevant
      .map((record) => {
        const session = sessions.get(record.sessionId);
        const course = courses.get(session.courseId);
        const deadline = Justification.deadline(session.date, course.justificationDeadlineDays);
        const row = justifications.get(record.id);
        return {
          recordId: record.id,
          status: record.status,
          date: session.date,
          startTime: session.startTime,
          course: { id: course.id, code: course.code, name: course.name },
          deadline,
          canJustify: record.status === AttendanceStatus.ABSENT && !row && now < deadline,
          justification: row ? Justification.fromRecord(row) : null,
        };
      })
      .sort((a, b) => b.startTime - a.startTime);
  }

  async getForProfessor(professorId, { status = 'PENDING' } = {}) {
    const statuses =
      status === 'DECIDED' ? [JustificationStatus.APPROVED, JustificationStatus.REJECTED] : [JustificationStatus.PENDING];
    const courseIds = await this.#repository.findTaughtCourseIds(professorId);
    if (courseIds.length === 0) return [];
    const courses = await Promise.all(
      courseIds.map(async (courseId) => ({
        courseId,
        notGroupIds: (await this.#sessions.getTeaching(courseId)).groupsOfOthers(professorId),
      })),
    );
    const rows = await this.#repository.findForProfessor(professorId, courses, statuses);
    const sessions = await this.#sessionsById(rows.map((r) => r.sessionId));
    return rows.map((row) =>
      Justification.fromRecord({ ...row, session: JustificationsService.#when(sessions.get(row.sessionId)) }),
    );
  }

  /**
   * Pre: the actor teaches the student's group, the justification is PENDING and its record still ABSENT.
   * Post: APPROVED (with reviewer, time and optional comment) and the record EXCUSED; audited;
   * observers told. If excusing fails, the justification goes back to PENDING.
   */
  async approve(justificationId, actor, comment) {
    const text = JustificationsService.#comment(comment, false);
    const justification = await this.#loadForProfessor(justificationId, actor.id);
    const next = justification.state.approve(justification);

    const record = await this.#attendance.getRecord(justification.recordId);
    if (record.status !== AttendanceStatus.ABSENT) {
      throw new InvalidStateError('Mungesa është ndryshuar ndërkohë (nuk është më mungesë). Refuzojeni arsyetimin.');
    }
    const decided = await this.#decide(justification, next, actor, text);
    try {
      await this.#attendance.markExcused(justification.recordId);
    } catch (err) {
      await this.#repository.decideIf(justification.id, next, {
        status: JustificationStatus.PENDING,
        reviewerId: null,
        reviewedAt: null,
        reviewComment: null,
      });
      throw err;
    }
    await this.#record(actor, AuditAction.JUSTIFICATION_APPROVED, decided.id, { recordId: decided.recordId, comment: text });
    await this.#notify('onDecided', decided);
    return decided;
  }

  /**
   * Pre: the actor teaches the student's group, the justification is PENDING, the comment has 3–500 characters.
   * Post: REJECTED with reviewer, time and comment; the absence stays; audited; observers told.
   */
  async reject(justificationId, actor, comment) {
    const text = JustificationsService.#comment(comment, true);
    const justification = await this.#loadForProfessor(justificationId, actor.id);
    const next = justification.state.reject(justification);
    const decided = await this.#decide(justification, next, actor, text);
    await this.#record(actor, AuditAction.JUSTIFICATION_REJECTED, decided.id, { recordId: decided.recordId, comment: text });
    await this.#notify('onDecided', decided);
    return decided;
  }

  /** @returns {Promise<{name: string, type: string, data: Uint8Array}>} */
  async getDocument(justificationId, user) {
    const row = await this.#repository.findDocument(justificationId);
    if (!row) throw new NotFoundError('Arsyetimi nuk u gjet.');
    const allowed =
      (user.role === UserRole.STUDENT && row.studentId === user.id) ||
      (user.role === UserRole.PROFESSOR && (row.reviewerId === user.id || (await this.#isProfessorOf(user.id, row))));
    if (!allowed) throw new ForbiddenError('Nuk keni qasje në këtë dokument.');
    if (!row.documentData) throw new NotFoundError('Ky arsyetim nuk ka dokument.');
    return { name: row.documentName, type: row.documentType, data: row.documentData };
  }

  // ---------- helpers ----------

  async #loadForProfessor(justificationId, professorId) {
    const row = await this.#repository.findById(justificationId);
    if (!row) throw new NotFoundError('Arsyetimi nuk u gjet.');
    if (!(await this.#isProfessorOf(professorId, row))) {
      throw new ForbiddenError('Nuk e jepni këtë lëndë për grupin e studentit.');
    }
    const session = await this.#sessions.getSession(row.sessionId);
    return Justification.fromRecord({ ...row, session: JustificationsService.#when(session) });
  }

  async #isProfessorOf(professorId, row) {
    const teaching = await this.#sessions.getTeaching(row.courseId);
    return teaching.isProfessorOf(professorId, homeGroupId(row));
  }

  /** Compare-and-set from PENDING: two professors deciding at once cannot both win. */
  async #decide(justification, next, actor, comment) {
    const changes = { status: next, reviewerId: actor.id, reviewedAt: this.#now(), reviewComment: comment };
    if (!(await this.#repository.decideIf(justification.id, JustificationStatus.PENDING, changes))) {
      throw new InvalidStateError('Arsyetimi u vendos ndërkohë. Rifreskoni listën.');
    }
    return justification.with(changes);
  }

  /** getSession() once per distinct session. */
  async #sessionsById(ids) {
    const unique = [...new Set(ids)];
    const sessions = await Promise.all(unique.map((id) => this.#sessions.getSession(id)));
    return new Map(sessions.map((s) => [s.id, s]));
  }

  static #when(session) {
    return session ? { date: session.date, startTime: session.startTime } : null;
  }

  static #comment(comment, required) {
    const text = typeof comment === 'string' ? comment.trim() : '';
    if (!text && !required) return null;
    if (text.length < COMMENT_MIN || text.length > COMMENT_MAX) {
      throw new InvalidInputError(`Shkruani një koment (${COMMENT_MIN}–${COMMENT_MAX} shkronja).`);
    }
    return text;
  }

  /** One failing observer is logged and does not stop the others or undo the action. */
  async #notify(method, ...args) {
    for (const observer of this.#observers) {
      try {
        await observer[method](...args);
      } catch (err) {
        console.error(`Justification observer ${method} failed:`, err);
      }
    }
  }

  #record(actor, action, justificationId, details) {
    return this.#audit?.record({
      action,
      actorId: actor.id,
      entityType: 'Justification',
      entityId: justificationId,
      details,
      ip: actor.ip ?? null,
    });
  }
}

/** The home group the student has now, or null. */
function homeGroupId({ student }) {
  return student?.homeGroup?.id ?? null;
}
