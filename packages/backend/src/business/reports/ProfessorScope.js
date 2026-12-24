import { AttendanceStatus } from '@attendly/shared';

const byGroupName = (a, b) =>
  Number(!a) - Number(!b) || // students without a group come last
  (a?.name ?? '').localeCompare(b?.name ?? '', 'sq', { numeric: true }) || // G2a before G10a
  (a?.location ?? '').localeCompare(b?.location ?? '', 'sq');

/**
 * What one professor's report of a course covers: the students of the groups they teach, and the students of
 * other groups who came to their sessions (guests), who never count in the numbers.
 *
 * A record belongs to the group the student was in at that moment, so a student who moves leaves the old
 * group's percentage as it was. Items are `{ record, session }`, as ReportsService pairs them.
 */
export class ProfessorScope {
  #professorId;
  #teaching;
  /** @type {Map<string, string | null>} student id → current home group */
  #currentGroup;

  /**
   * @param {object} data
   * @param {string} data.professorId
   * @param {import('../sessions/CourseTeaching.js').CourseTeaching} data.teaching
   * @param {{id: string, group?: {id: string, name: string, location: string} | null}[]} data.students the
   *   active students of the course
   */
  constructor({ professorId, teaching, students }) {
    this.#professorId = professorId;
    this.#teaching = teaching;
    this.#currentGroup = new Map(students.map(({ id, group }) => [id, group?.id ?? null]));
    /** The professor's own students, by group; inside a group the order stays (by name). */
    this.students = students
      .filter(({ group }) => teaching.isProfessorOf(professorId, group?.id))
      .sort((a, b) => byGroupName(a.group, b.group));
  }

  /** The groups of the own students, in the same order. */
  get groups() {
    return [...new Map(this.students.filter(({ group }) => group).map(({ group }) => [group.id, group])).values()];
  }

  /** @returns {string | null} the student's group when the record was made */
  groupIdOf({ homeGroupId, studentId }) {
    return homeGroupId ?? this.#currentGroup.get(studentId) ?? null;
  }

  /** The record counts in this professor's percentages, wherever the lecture was followed. */
  isOwnRecord({ record }) {
    return this.#teaching.isProfessorOf(this.#professorId, this.groupIdOf(record));
  }

  /** The session was for the professor's groups, or for the whole course. */
  isOwnSession({ session }) {
    const groups = session.groups ?? [];
    return groups.length === 0 || groups.some(({ id }) => this.#teaching.isProfessorOf(this.#professorId, id));
  }

  /** The professor stood in front of the class. */
  isConducted({ session }) {
    return session.professorId === this.#professorId;
  }

  wasThere({ record }) {
    return record.status === AttendanceStatus.PRESENT || record.status === AttendanceStatus.LATE;
  }

  /** The student has a group, and the session was for others. */
  isVisit({ record, session }) {
    const groupId = this.groupIdOf(record);
    const groups = session.groups ?? [];
    return groupId !== null && groups.length > 0 && !groups.some(({ id }) => id === groupId);
  }

  /** Somebody else's student who followed this professor's lecture. */
  isGuest(item) {
    return this.isConducted(item) && this.wasThere(item) && this.isVisit(item) && !this.isOwnRecord(item);
  }
}
