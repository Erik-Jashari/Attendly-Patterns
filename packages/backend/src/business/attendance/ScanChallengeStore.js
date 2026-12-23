import { randomBytes } from 'node:crypto';

/**
 * One-time random values a phone must sign to send a scan. Each belongs to one student, works once
 * and only for a short time, so a captured scan request cannot be sent again.
 * In memory = one server instance (a restart forgets open challenges: the student scans again);
 * with several instances this would move to Redis.
 */
export class ScanChallengeStore {
  /** @type {Map<string, {studentId: string, expiresAt: number}>} oldest first */
  #entries = new Map();
  #ttlMs;
  #now;

  /**
   * @param {number} [ttlMs] how long a challenge stays usable
   * @param {() => Date} [now]
   */
  constructor(ttlMs = 30_000, now = () => new Date()) {
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  /** @param {string} studentId @returns {{challenge: string, expiresAt: Date}} */
  issue(studentId) {
    this.#removeExpired();
    const challenge = randomBytes(32).toString('base64url');
    const expiresAt = this.#now().getTime() + this.#ttlMs;
    this.#entries.set(challenge, { studentId, expiresAt });
    return { challenge, expiresAt: new Date(expiresAt) };
  }

  /**
   * Uses the challenge up. Synchronous, so of two parallel scans only one can get true.
   * @returns {boolean} false if it is unknown, already used, expired or another student's
   *   (which stays usable for its owner)
   */
  consume(challenge, studentId) {
    const entry = this.#entries.get(challenge);
    if (!entry || entry.studentId !== studentId) return false;
    this.#entries.delete(challenge);
    return entry.expiresAt > this.#now().getTime();
  }

  /** All entries live equally long, so the expired ones are always at the front. */
  #removeExpired() {
    const now = this.#now().getTime();
    for (const [challenge, { expiresAt }] of this.#entries) {
      if (expiresAt > now) return;
      this.#entries.delete(challenge);
    }
  }
}
