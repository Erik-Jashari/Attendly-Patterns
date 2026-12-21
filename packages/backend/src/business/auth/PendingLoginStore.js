import { InvalidStateError } from '../../common/errors/domain-errors.js';

/**
 * Short-lived, single-use values kept in server memory: an external login between "go to Microsoft"
 * and "Microsoft sent the user back" (10 min), and the one-time login code the browser exchanges
 * for its tokens (60 s). take() removes the value, so each one works only once.
 * In memory = one server instance; with several instances this would move to Redis or the database.
 */
export class PendingLoginStore {
  static #MAX_ENTRIES = 10_000; // a flood of unfinished logins cannot fill the memory

  #entries = new Map();
  #ttlMs;
  #now;

  /**
   * @param {number} ttlMs how long a value stays usable
   * @param {() => Date} [now]
   */
  constructor(ttlMs, now = () => new Date()) {
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  put(key, value) {
    this.#removeExpired();
    if (this.#entries.size >= PendingLoginStore.#MAX_ENTRIES) {
      throw new InvalidStateError('Shumë kyçje njëkohësisht. Provoni përsëri pas pak.');
    }
    this.#entries.set(key, { value, expiresAt: this.#now().getTime() + this.#ttlMs });
  }

  /** @returns {any | null} the value, once; null if unknown, already taken or expired */
  take(key) {
    const entry = this.#entries.get(key);
    this.#entries.delete(key);
    if (!entry || entry.expiresAt <= this.#now().getTime()) return null;
    return entry.value;
  }

  #removeExpired() {
    const now = this.#now().getTime();
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= now) this.#entries.delete(key);
    }
  }
}
