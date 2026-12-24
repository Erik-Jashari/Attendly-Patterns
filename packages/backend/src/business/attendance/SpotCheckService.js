import { AttendanceStatus, SPOT_CHECK_SIZE, SessionStatus } from '@attendly/shared';
import { InvalidStateError } from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { SpotCheckPicker } from './SpotCheckPicker.js';

const NO_ANSWER_NOTE = 'Kontroll me emra: nuk u përgjigj.';

/**
 * The name check: Attendly picks a few marked students and the professor calls them. It finds the ones a friend
 * scanned in, also with the student's own unlocked phone. The headcount says that somebody is missing, this says who.
 */
export class SpotCheckService {
  #repository;
  #attendance;
  #sessions;
  #audit;
  #picker;
  #now;

  /**
   * @param {object} deps
   * @param {import('../../data/attendance/AttendanceRepository.js').AttendanceRepository} deps.repository
   * @param {import('./IAttendanceService.js').IAttendanceService} deps.attendance
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {import('../audit/AuditService.js').AuditService | null} [deps.audit]
   * @param {SpotCheckPicker} [deps.picker]
   * @param {() => Date} [deps.now]
   */
  constructor({ repository, attendance, sessions, audit = null, picker = new SpotCheckPicker(), now = () => new Date() }) {
    this.#repository = repository;
    this.#attendance = attendance;
    this.#sessions = sessions;
    this.#audit = audit;
    this.#picker = picker;
    this.#now = now;
  }

  /**
   * Pre: the actor conducts the session, it is OPEN and its rules have the name check on.
   * Post: nothing changes yet; an audit entry with the picked students.
   * @param {{ id: string, ip?: string }} actor
   * @returns {Promise<{recordId: string, student: {firstName: string, lastName: string}}[]>} at most
   *   SPOT_CHECK_SIZE names; empty when everybody who scanned has answered
   * @throws NotFoundError, ForbiddenError, InvalidStateError
   */
  async pick(sessionId, actor) {
    await this.#assertRunning(sessionId, actor);
    const records = await this.#attendance.getSessionRecords(sessionId, actor.id);
    const picked = this.#picker.pick(records, SPOT_CHECK_SIZE);
    if (picked.length > 0) {
      const studentIds = picked.map((record) => record.studentId);
      await this.#record(actor, 'ClassSession', sessionId, { studentIds });
    }
    return picked.map(({ id, student }) => ({ recordId: id, student }));
  }

  /**
   * Pre: as for pick, and the student is marked as there.
   * Post: answered = the time is noted and the name is not picked again; not answered = the student is ABSENT,
   * exactly as if the professor had changed it by hand (note, audit entry, limit warnings).
   * @param {string} recordId
   * @param {boolean} answered
   * @param {{ id: string, ip?: string }} actor
   */
  async answer(recordId, answered, actor) {
    const { sessionId, studentId } = await this.#attendance.getRecord(recordId);
    await this.#assertRunning(sessionId, actor);
    if (!answered) {
      await this.#attendance.changeStatus(recordId, AttendanceStatus.ABSENT, NO_ANSWER_NOTE, actor);
      return;
    }
    if (!(await this.#repository.saveCalled(recordId, this.#now()))) {
      throw new InvalidStateError('Studenti nuk është më i shënuar si prezent.');
    }
    await this.#record(actor, 'AttendanceRecord', recordId, { sessionId, studentId, answered });
  }

  // ---------- helpers ----------

  async #assertRunning(sessionId, actor) {
    const session = await this.#sessions.getOwnSession(sessionId, actor.id);
    if (!session.security?.spotCheck) throw new InvalidStateError('Kjo seancë nuk e ka kontrollin me emra.');
    // After the class nobody is there to answer.
    if (session.status !== SessionStatus.OPEN) throw new InvalidStateError('Emrat thirren vetëm gjatë seancës së hapur.');
  }

  #record(actor, entityType, entityId, details) {
    return this.#audit?.record({
      action: AuditAction.SPOT_CHECK,
      actorId: actor.id,
      entityType,
      entityId,
      details,
      ip: actor.ip ?? null,
    });
  }
}
