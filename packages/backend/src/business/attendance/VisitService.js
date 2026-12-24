import { AttendanceStatus } from '@attendly/shared';

/** After each change the week is read again, in case another request changed it meanwhile. */
const MAX_ROUNDS = 3;

/**
 * Students who follow a lecture with another group. It applies SameWeekVisitPolicy to the stored records:
 * a missed session becomes COVERED and points to its visit, or becomes ABSENT again.
 * Used by AttendanceService after every change of a record in a session that has groups.
 */
export class VisitService {
  #repository;
  #policy;

  /**
   * @param {object} deps
   * @param {import('../../data/attendance/AttendanceRepository.js').AttendanceRepository} deps.repository
   * @param {import('./SameWeekVisitPolicy.js').SameWeekVisitPolicy} deps.policy
   */
  constructor({ repository, policy }) {
    this.#repository = repository;
    this.#policy = policy;
  }

  /** @param {{groups?: {id: string}[]}} session @param {string | null} homeGroupId */
  isVisit(session, homeGroupId) {
    return this.#policy.isVisit((session.groups ?? []).map(({ id }) => id), homeGroupId);
  }

  /**
   * Pre: the students' records in `session` are already stored.
   * Post: in the week of the session, every missed session of these students in its course is replaced or not,
   * as the policy says.
   * @returns {Promise<{sessionId: string, studentId: string, status: string}[]>} the records that ended up
   *   with another status: COVERED or ABSENT
   */
  async settle(session, studentIds) {
    if (!session.groups?.length || studentIds.length === 0) return [];
    const { from, to } = this.#policy.weekOf(session.date);
    const before = new Map(); // record id → the record as it was first seen
    const after = new Map(); // record id → its last status
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const records = await this.#repository.findWithSessions({ courseId: session.courseId, studentIds, from, to });
      const changes = groupBy(records, (r) => r.studentId).flatMap((ofStudent) => this.#policy.match(ofStudent));
      if (changes.length === 0) break;
      for (const { record, visitId } of changes) {
        if (!before.has(record.id)) before.set(record.id, { ...record });
        if (await this.#repository.setCoveredBy(record, visitId)) {
          after.set(record.id, visitId ? AttendanceStatus.COVERED : AttendanceStatus.ABSENT);
        }
      }
    }
    return [...after]
      .map(([id, status]) => ({ sessionId: before.get(id).sessionId, studentId: before.get(id).studentId, status, was: before.get(id).status }))
      .filter(({ status, was }) => status !== was)
      .map(({ sessionId, studentId, status }) => ({ sessionId, studentId, status }));
  }

  /** The records that count for their student (SameWeekVisitPolicy.counted). */
  counted(records) {
    return this.#policy.counted(records);
  }
}

function groupBy(list, keyOf) {
  const groups = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (groups.has(key)) groups.get(key).push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}
