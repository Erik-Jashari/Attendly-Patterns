import { AttendanceStatus, MAX_HEADCOUNT, SessionStatus } from '@attendly/shared';
import { InvalidInputError, InvalidStateError } from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';

/**
 * The headcount: the professor says how many people are in the room, and Attendly compares it with the
 * students marked as there. More marked students than people means that somebody was scanned in without
 * being there, whatever the method (also with a friend's unlocked phone).
 * It never changes attendance: the professor decides what to do.
 */
export class HeadcountService {
  #repository;
  #attendance;
  #sessions;
  #audit;
  #now;

  /**
   * @param {object} deps
   * @param {import('../../data/reports/HeadcountRepository.js').HeadcountRepository} deps.repository
   * @param {import('../attendance/IAttendanceService.js').IAttendanceService} deps.attendance
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {import('../audit/AuditService.js').AuditService} [deps.audit]
   * @param {() => Date} [deps.now]
   */
  constructor({ repository, attendance, sessions, audit = null, now = () => new Date() }) {
    this.#repository = repository;
    this.#attendance = attendance;
    this.#sessions = sessions;
    this.#audit = audit;
    this.#now = now;
  }

  /**
   * @returns {Promise<{ marked: number, count: { people: number, marked: number, countedAt: Date } | null }>}
   *   how many students are marked now, and the last count with how many were marked then
   * @throws NotFoundError, ForbiddenError (not the session's professor)
   */
  async getHeadcount(sessionId, professorId) {
    const [marked, count] = await Promise.all([this.#marked(sessionId, professorId), this.#repository.find(sessionId)]);
    return { marked, count };
  }

  /**
   * Pre: the actor conducts the session, it is OPEN, its rules have the headcount on, and `people` is a
   * whole number from 0 to MAX_HEADCOUNT.
   * Post: the count and the number of marked students at this moment are stored; an audit entry.
   * @param {{ id: string, ip?: string }} actor
   * @returns the same as getHeadcount
   */
  async saveHeadcount(sessionId, people, actor) {
    if (!Number.isInteger(people) || people < 0 || people > MAX_HEADCOUNT) {
      throw new InvalidInputError(`Shkruani një numër nga 0 deri në ${MAX_HEADCOUNT}.`);
    }
    const session = await this.#sessions.getOwnSession(sessionId, actor.id);
    if (!session.security?.headcount) throw new InvalidStateError('Kjo seancë nuk e ka numërimin e të pranishmëve.');
    // After the class the students are gone, so there is nobody left to count.
    if (session.status !== SessionStatus.OPEN) throw new InvalidStateError('Numërimi bëhet vetëm gjatë seancës së hapur.');

    const marked = await this.#marked(sessionId, actor.id);
    const count = { people, marked, countedAt: this.#now() };
    await this.#repository.save(sessionId, count);
    await this.#audit?.record({
      action: AuditAction.HEADCOUNT_SAVED,
      actorId: actor.id,
      entityType: 'ClassSession',
      entityId: sessionId,
      details: { people, marked },
      ip: actor.ip ?? null,
    });
    return { marked, count };
  }

  /** Students marked PRESENT or LATE, by scan or by hand. Checks that the professor conducts the session. */
  async #marked(sessionId, professorId) {
    const records = await this.#attendance.getSessionRecords(sessionId, professorId);
    return records.filter(({ status }) => status === AttendanceStatus.PRESENT || status === AttendanceStatus.LATE).length;
  }
}
