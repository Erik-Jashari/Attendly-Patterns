import { randomBytes, randomInt } from 'node:crypto';

/** Without 0/O, 1/I/L: the professor reads the code from one window and types it into another. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Pairs the program on the professor's laptop with one session: a short code, typed once, becomes a token
 * that is good for that session's room code and nothing else. The program never sees the professor's login.
 * In memory = one server instance, like RoomCodeStore: after a restart the laptop is paired again.
 */
export class HelperPairingStore {
  static CODE_LENGTH = 6;
  /** How long a pairing code can be typed in. */
  static CODE_MS = 5 * 60_000;
  /** Longer than any class. A token also ends with its session. */
  static TOKEN_MS = 12 * 60 * 60_000;

  /** @typedef {{sessionId: string, professorId: string, expiresAt: number}} Pairing */
  /** @type {Map<string, Pairing>} */
  #codes = new Map();
  /** @type {Map<string, Pairing>} */
  #tokens = new Map();
  #now;

  /** @param {() => Date} [now] */
  constructor(now = () => new Date()) {
    this.#now = now;
  }

  /** A new code; an earlier one of the session stops working. @returns {{code: string, expiresAt: Date}} */
  offer(sessionId, professorId) {
    HelperPairingStore.#drop(this.#codes, sessionId);
    const code = Array.from({ length: HelperPairingStore.CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    const expiresAt = this.#now().getTime() + HelperPairingStore.CODE_MS;
    this.#codes.set(code, { sessionId, professorId, expiresAt });
    return { code, expiresAt: new Date(expiresAt) };
  }

  /** @param {string} sessionId @returns {boolean} whether a code of the session can still be typed in */
  isWaiting(sessionId) {
    const now = this.#now().getTime();
    return [...this.#codes.values()].some((pairing) => pairing.sessionId === sessionId && pairing.expiresAt > now);
  }

  /**
   * Uses the code up. A laptop that was paired with the session before is disconnected.
   * @param {string} code
   * @returns {{token: string, sessionId: string, professorId: string} | null} null if unknown, used or expired
   */
  redeem(code) {
    const pairing = this.#find(this.#codes, code);
    if (!pairing) return null;
    this.#codes.delete(code);
    const { sessionId, professorId } = pairing;
    HelperPairingStore.#drop(this.#tokens, sessionId);
    const token = randomBytes(32).toString('base64url');
    this.#tokens.set(token, { sessionId, professorId, expiresAt: this.#now().getTime() + HelperPairingStore.TOKEN_MS });
    return { token, sessionId, professorId };
  }

  /** @param {string} token @returns {{sessionId: string, professorId: string} | null} */
  find(token) {
    return this.#find(this.#tokens, token);
  }

  #find(map, key) {
    const now = this.#now().getTime();
    for (const [old, { expiresAt }] of map) if (expiresAt <= now) map.delete(old);
    return map.get(key) ?? null;
  }

  static #drop(map, sessionId) {
    for (const [key, pairing] of map) if (pairing.sessionId === sessionId) map.delete(key);
  }
}
