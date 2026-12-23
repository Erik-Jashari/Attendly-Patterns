import { randomBytes } from 'node:crypto';

/**
 * The code a student's phone broadcasts for a short time after its scan, so classmates' phones can confirm it.
 * Random, so it says nothing about the student, and as long as a room code: phones listen for both at once.
 * In memory = one server instance, like RoomCodeStore.
 */
export class PeerCodeStore {
  /** How long the phone broadcasts its code. */
  static BROADCAST_MS = 2 * 60_000;
  /** How long a code counts: the broadcast, then a classmate's listening and the way to the server. */
  static ACCEPT_MS = PeerCodeStore.BROADCAST_MS + 30_000;

  /** @type {Map<string, {sessionId: string, studentId: string, issuedAt: number}>} by code, oldest first */
  #codes = new Map();
  #now;

  /** @param {() => Date} [now] */
  constructor(now = () => new Date()) {
    this.#now = now;
  }

  /** @returns {string} 12 bytes as base64url */
  issue(sessionId, studentId) {
    this.#removeExpired();
    const code = randomBytes(12).toString('base64url');
    this.#codes.set(code, { sessionId, studentId, issuedAt: this.#now().getTime() });
    return code;
  }

  /** @returns {string | null} null if the code is unknown, too old or from another session */
  studentOf(code, sessionId) {
    this.#removeExpired();
    const owner = this.#codes.get(code);
    return owner?.sessionId === sessionId ? owner.studentId : null;
  }

  #removeExpired() {
    const oldest = this.#now().getTime() - PeerCodeStore.ACCEPT_MS;
    for (const [code, { issuedAt }] of this.#codes) {
      if (issuedAt >= oldest) return;
      this.#codes.delete(code);
    }
  }
}
