/**
 * Finds students who keep scanning at the same moment, class after class: a sign that one person scans
 * for both. It is only a hint, because friends who sit together do the same honestly.
 *
 * In a full class everybody scans within a minute or two, so two students are often close by chance. For
 * every session the detector first measures how common that is (the share of all pairs that were close),
 * and reports a pair only when its number of close scans is too high to be chance.
 */
export class PairDetector {
  /** Scans at most this far apart count as "together". */
  static CLOSE_MS = 10_000;
  /** Fewer sessions than this prove nothing. */
  static MIN_SESSIONS = 5;
  /** "Always": together in at least this share of the sessions that both scanned. */
  static MIN_SHARE = 0.8;
  /** How many pairs may be reported by pure chance, on average, for a whole course. */
  static MAX_FALSE_PAIRS = 0.05;

  /**
   * @param {{ studentId: string, scannedAt: Date }[][]} sessions the QR scans of each session (one per student)
   * @returns {{ studentIds: [string, string], together: number, shared: number }[]} most sessions together first
   */
  detect(sessions) {
    /** @type {Map<string, { studentIds: [string, string], together: number, chances: number[] }>} */
    const pairs = new Map();
    for (const scans of sessions) {
      const inSession = PairDetector.#pairsOf(scans);
      const chance = inSession.filter(({ close }) => close).length / inSession.length;
      for (const { studentIds, close } of inSession) {
        const key = studentIds.join('|');
        const pair = pairs.get(key) ?? { studentIds, together: 0, chances: [] };
        if (close) pair.together++;
        pair.chances.push(chance);
        pairs.set(key, pair);
      }
    }

    const candidates = [...pairs.values()].filter(({ chances }) => chances.length >= PairDetector.MIN_SESSIONS);
    return candidates
      .filter(({ together, chances }) => together >= PairDetector.MIN_SHARE * chances.length)
      // The more pairs are looked at, the rarer a coincidence must be to count.
      .filter(({ together, chances }) =>
        PairDetector.#atLeast(together, chances) * candidates.length < PairDetector.MAX_FALSE_PAIRS)
      .map(({ studentIds, together, chances }) => ({ studentIds, together, shared: chances.length }))
      .sort((a, b) => b.together - a.together || b.together / b.shared - a.together / a.shared);
  }

  /** Every two students of one session, and whether they scanned together. */
  static #pairsOf(scans) {
    const sorted = [...scans].sort((a, b) => (a.studentId < b.studentId ? -1 : 1)); // the same key in every session
    return sorted.flatMap((a, i) =>
      sorted.slice(i + 1).map((b) => ({
        studentIds: [a.studentId, b.studentId],
        close: Math.abs(a.scannedAt.getTime() - b.scannedAt.getTime()) <= PairDetector.CLOSE_MS,
      })),
    );
  }

  /** The probability of being together at least `count` times, when session i has probability `chances[i]`. */
  static #atLeast(count, chances) {
    let exactly = [1]; // exactly[k] = probability of k times so far
    for (const p of chances) {
      exactly = Array.from({ length: exactly.length + 1 }, (_, k) => (exactly[k] ?? 0) * (1 - p) + (exactly[k - 1] ?? 0) * p);
    }
    return exactly.slice(count).reduce((sum, probability) => sum + probability, 0);
  }
}
