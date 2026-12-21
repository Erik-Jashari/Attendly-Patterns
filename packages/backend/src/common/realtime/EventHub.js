/**
 * In-memory publish/subscribe per topic (Observer / Publish–Subscribe), the backbone of the live
 * pages (Server-Sent Events). Services publish without knowing who listens; each open SSE
 * connection subscribes to one topic, e.g. "session:<id>".
 *
 * One instance is created in app.js and injected where it is needed. It lives in the memory of one
 * server process: with several backend instances, a shared broker (e.g. Redis pub/sub) would be needed.
 *
 * @typedef {{ type: string, data: object, at: Date }} HubEvent
 */
export class EventHub {
  /** @type {Map<string, Set<(event: HubEvent) => void>>} */
  #topics = new Map();
  #now;

  /** @param {() => Date} [now] clock, replaceable in tests */
  constructor(now = () => new Date()) {
    this.#now = now;
  }

  /**
   * Delivers the event to every subscriber of the topic, synchronously. A failing subscriber is
   * logged and never stops the others or the service that published.
   * @param {string} topic
   * @param {string} type
   * @param {object} [data]
   * @returns {number} how many subscribers got it
   */
  publish(topic, type, data = {}) {
    const listeners = this.#topics.get(topic);
    if (!listeners) return 0;
    const event = Object.freeze({ type, data, at: this.#now() });
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (err) {
        console.error(`EventHub subscriber of ${topic} failed:`, err);
      }
    }
    return listeners.size;
  }

  /**
   * @param {string} topic
   * @param {(event: HubEvent) => void} listener
   * @returns {() => void} unsubscribe (safe to call twice)
   */
  subscribe(topic, listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    let listeners = this.#topics.get(topic);
    if (!listeners) {
      listeners = new Set();
      this.#topics.set(topic, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && this.#topics.get(topic) === listeners) this.#topics.delete(topic);
    };
  }

  /** @param {string} topic @returns {number} */
  subscriberCount(topic) {
    return this.#topics.get(topic)?.size ?? 0;
  }
}
