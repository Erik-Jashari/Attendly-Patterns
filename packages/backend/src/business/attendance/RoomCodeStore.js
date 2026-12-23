import { randomBytes } from 'node:crypto';

/**
 * The changing code a professor's laptop broadcasts over Bluetooth, one per session. Random, so it says
 * nothing about the class, and short enough for one Bluetooth advertisement (12 bytes).
 * In memory = one server instance, like ScanChallengeStore: after a restart the laptop gets a new code.
 */
export class RoomCodeStore {
  /** How long a code is broadcast before the next one. */
  static CHANGE_MS = 10_000;
  /** How long after it was made a code still counts: its own 10 s, 20 s of listening and the way to the server. */
  static ACCEPT_MS = 40_000;

  /** @type {Map<string, {sessionId: string, issuedAt: number}>} by code, oldest first */
  #codes = new Map();
  /** @type {Map<string, {code: string, issuedAt: number}>} the newest code by session */
  #newest = new Map();
  #now;

  /** @param {() => Date} [now] */
  constructor(now = () => new Date()) {
    this.#now = now;
  }

  /** @param {string} sessionId @returns {{code: string, changesAt: Date}} the same code until changesAt */
  current(sessionId) {
    this.#removeExpired();
    const now = this.#now().getTime();
    let newest = this.#newest.get(sessionId);
    if (!newest || now >= newest.issuedAt + RoomCodeStore.CHANGE_MS) {
      newest = { code: randomBytes(12).toString('base64url'), issuedAt: now };
      this.#newest.set(sessionId, newest);
      this.#codes.set(newest.code, { sessionId, issuedAt: now });
    }
    return { code: newest.code, changesAt: new Date(newest.issuedAt + RoomCodeStore.CHANGE_MS) };
  }

  /** @param {string} code @returns {string | null} null if the code is unknown or too old */
  sessionOf(code) {
    this.#removeExpired();
    return this.#codes.get(code)?.sessionId ?? null;
  }

  /** @param {string} sessionId @returns {boolean} whether the session's laptop asked for a code recently */
  isBroadcasting(sessionId) {
    this.#removeExpired();
    return this.#newest.has(sessionId);
  }

  #removeExpired() {
    const oldest = this.#now().getTime() - RoomCodeStore.ACCEPT_MS;
    for (const [code, { sessionId, issuedAt }] of this.#codes) {
      if (issuedAt >= oldest) return;
      this.#codes.delete(code);
      if (this.#newest.get(sessionId)?.code === code) this.#newest.delete(sessionId);
    }
  }
}
