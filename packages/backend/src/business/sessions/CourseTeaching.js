/**
 * Who teaches which group of a course, and the only place that decides it: the professors who have a weekly
 * lesson with the group, or, for a group without one, those who conducted most of its sessions. A single
 * session taken over by somebody else changes nothing.
 *
 * A student whose group has no professor here (no group at all, a group without lessons, or a course for
 * everybody) belongs to every professor of the course, so nobody is left without one.
 *
 * It also decides which absence limit counts for a student: the one of the professor of their group.
 */
export class CourseTeaching {
  #professorIds;
  #assistantIds;
  #maxAbsences;
  #ownLimits;
  /** @type {Map<string, string[]>} group id → its professors */
  #byGroup = new Map();

  /**
   * @param {object} data
   * @param {string[]} data.professorIds the active professors of the course; anybody else is ignored
   * @param {{professorId: string, groupIds: string[]}[]} data.lessons the weekly lessons of the course
   * @param {{professorId: string, groupIds: string[]}[]} data.sessions its sessions that were not cancelled
   * @param {string[]} [data.assistantIds] which of the professors are assistants
   * @param {number | null} [data.maxAbsences] the course's absence limit
   * @param {Record<string, number | null>} [data.ownLimits] the professors who chose another limit; null = no limit
   */
  constructor({ professorIds, lessons, sessions, assistantIds = [], maxAbsences = null, ownLimits = {} }) {
    this.#professorIds = professorIds;
    this.#assistantIds = assistantIds;
    this.#maxAbsences = maxAbsences;
    this.#ownLimits = ownLimits;
    for (const groupId of new Set([...lessons, ...sessions].flatMap(({ groupIds }) => groupIds))) {
      const taughtBy = (list) =>
        list
          .filter(({ professorId, groupIds }) => groupIds.includes(groupId) && professorIds.includes(professorId))
          .map(({ professorId }) => professorId);
      const weekly = taughtBy(lessons);
      const professors = weekly.length > 0 ? [...new Set(weekly)] : mostFrequent(taughtBy(sessions));
      if (professors.length > 0) this.#byGroup.set(groupId, professors);
    }
  }

  /** @param {string | null | undefined} groupId the student's home group @returns {string[]} */
  professorsOf(groupId) {
    return [...(this.#byGroup.get(groupId) ?? this.#professorIds)];
  }

  /** @param {string} professorId @param {string | null | undefined} groupId the student's home group */
  isProfessorOf(professorId, groupId) {
    return this.professorsOf(groupId).includes(professorId);
  }

  /** The absence limit a professor chose for the course. @returns {number | null} null = no limit */
  limitOf(professorId) {
    return Object.hasOwn(this.#ownLimits, professorId) ? this.#ownLimits[professorId] : this.#maxAbsences;
  }

  /**
   * The absence limit of the students of a group. When several people teach the group, the professor's counts
   * and not the assistant's; of several professors, the lowest number.
   * @param {string | null | undefined} groupId the student's home group
   * @returns {number | null} null = no limit
   */
  maxAbsencesOf(groupId) {
    const all = this.professorsOf(groupId);
    if (all.length === 0) return this.#maxAbsences;
    const professors = all.filter((id) => !this.#assistantIds.includes(id));
    const limits = (professors.length > 0 ? professors : all).map((id) => this.limitOf(id)).filter((limit) => limit !== null);
    return limits.length > 0 ? Math.min(...limits) : null;
  }

  /** The groups whose students do not belong to this professor. @returns {string[]} */
  groupsOfOthers(professorId) {
    return [...this.#byGroup.keys()].filter((groupId) => !this.isProfessorOf(professorId, groupId));
  }
}

/** The value that appears most often; several when it is a tie. */
function mostFrequent(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const most = Math.max(...counts.values());
  return [...counts].filter(([, count]) => count === most).map(([value]) => value);
}
