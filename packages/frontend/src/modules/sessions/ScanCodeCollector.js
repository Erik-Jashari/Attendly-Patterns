// Collects what a phone's camera reads until there is something to send: one code, or two codes
// in a row when the QR says the class needs two (ScanCode in @attendly/shared).
import { ScanCode } from '@attendly/shared';

/** A first code that has not been seen for this long may have been followed by one we missed. */
const MAX_PAUSE_MS = 3000;

export class ScanCodeCollector {
  /** @type {{token: string, seenAt: number} | null} the latest of the two-code codes read */
  #latest = null;

  /** @returns {boolean} true while the first of two codes has been read */
  get waiting() {
    return this.#latest !== null;
  }

  /**
   * @param {string} text what the camera read
   * @param {number} [now] milliseconds
   * @returns {string | null} the value to send to the server, or null: keep reading
   */
  add(text, now = Date.now()) {
    const { token, pair } = ScanCode.fromQr(text);
    if (!pair) return token;
    const previous = this.#latest;
    this.#latest = { token, seenAt: now };
    if (!previous || previous.token === token || now - previous.seenAt > MAX_PAUSE_MS) return null;
    return ScanCode.join([previous.token, token]);
  }
}
