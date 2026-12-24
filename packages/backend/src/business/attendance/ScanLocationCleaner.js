const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Privacy: forgets where scans were made (exact location and IP address) after RETENTION_DAYS. The
 * attempt itself stays, with its result, reason and distance from the room, so the professor's list
 * of suspicious attempts keeps working.
 * start() also runs once immediately, so data that got too old while the server was down goes at startup.
 */
export class ScanLocationCleaner {
  static RETENTION_DAYS = 30;

  #repository;
  #intervalMs;
  #now;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  #timer;

  /**
   * @param {{forgetScanOrigins(before: Date): Promise<number>}} repository
   * @param {number} [intervalMs] one hour, so data is kept at most an hour too long
   * @param {() => Date} [now]
   */
  constructor(repository, intervalMs = HOUR_MS, now = () => new Date()) {
    this.#repository = repository;
    this.#intervalMs = intervalMs;
    this.#now = now;
  }

  /** Cleans now and then every intervalMs. A second call does not create a second timer. */
  start() {
    if (this.#timer) return;
    this.#tick();
    this.#timer = setInterval(() => this.#tick(), this.#intervalMs);
    this.#timer.unref?.(); // the timer alone does not keep the Node process alive
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** @returns {Promise<number>} how many attempts were cleaned */
  clean() {
    return this.#repository.forgetScanOrigins(new Date(this.#now().getTime() - ScanLocationCleaner.RETENTION_DAYS * DAY_MS));
  }

  /** Errors are logged and the timer keeps running. */
  async #tick() {
    try {
      const count = await this.clean();
      if (count > 0) console.log(`ScanLocationCleaner: forgot the location and IP address of ${count} old scan(s).`);
    } catch (err) {
      console.error('ScanLocationCleaner: clean-up failed:', err);
    }
  }
}
