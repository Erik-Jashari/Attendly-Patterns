/**
 * Which phones of one session heard each other, and who is connected to the professor's laptop through them.
 * The laptop reaches the front rows, the front rows confirm the middle, and the middle the back.
 * Friends sitting together somewhere else hear only each other, so they never connect.
 */
export class ClassmateLinks {
  /** One friend is not enough. */
  static MIN_WITNESSES = 2;
  /** From the laptop to the last student, so that a chain cannot stretch down a corridor. */
  static MAX_STEPS = 4;

  /** @type {Map<string, Set<string>>} both directions: it does not matter which of the two phones listened */
  #heard = new Map();

  add(a, b) {
    if (a === b) return;
    this.#of(a).add(b);
    this.#of(b).add(a);
  }

  /** The student scanned anew: what their phone heard before no longer counts. */
  forget(studentId) {
    for (const other of this.#heard.get(studentId) ?? []) this.#heard.get(other).delete(studentId);
    this.#heard.delete(studentId);
  }

  /**
   * @param {Iterable<string>} nearLaptop the students whose phones heard the laptop itself (step 1)
   * @returns {Map<string, number>} the others who are connected, with the number of classmates who confirm them
   */
  connected(nearLaptop) {
    const linked = new Set(nearLaptop);
    const found = new Map();
    for (let step = 2; step <= ClassmateLinks.MAX_STEPS; step += 1) {
      // Decided for the whole step first: students of the same step do not confirm each other.
      const next = [...this.#heard]
        .filter(([studentId]) => !linked.has(studentId))
        .map(([studentId, others]) => [studentId, [...others].filter((other) => linked.has(other)).length])
        .filter(([, witnesses]) => witnesses >= ClassmateLinks.MIN_WITNESSES);
      if (next.length === 0) break;
      for (const [studentId, witnesses] of next) {
        linked.add(studentId);
        found.set(studentId, witnesses);
      }
    }
    return found;
  }

  #of(studentId) {
    if (!this.#heard.has(studentId)) this.#heard.set(studentId, new Set());
    return this.#heard.get(studentId);
  }
}
