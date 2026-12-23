import { SessionEventType, SessionStatus, sessionTopic } from '@attendly/shared';
import { DomainErrorCode } from '../../common/errors/domain-errors.js';

/** A comment line every 25 s keeps proxies from closing a quiet connection. */
const HEARTBEAT_MS = 25_000;
/** Ask for the next QR code just after the current one expires. */
const REFRESH_MARGIN_MS = 250;
const RETRY_AFTER_ERROR_MS = 5_000;

/**
 * One open Server-Sent Events connection of a professor watching a session
 * (GET /api/sessions/:id/events). Pure transport: it relays the session's events from the
 * EventHub to the browser as SSE frames, and nothing else.
 *
 * On connect it sends a snapshot (STATE, and the current TOKEN if the session is open). While the
 * session is open it asks ISessionsService for the code again when the current one expires; the
 * service rotates it and publishes the new TOKEN to every watcher. So the projector gets each new
 * code the moment it is valid, without polling.
 */
export class SessionEventStream {
  #res;
  #hub;
  #service;
  #session;
  #professorId;
  #unsubscribe = null;
  #heartbeat = null;
  #refreshTimer = null;
  #lastToken = null;
  #closed = false;

  /**
   * @param {object} deps
   * @param {import('express').Response} deps.res
   * @param {import('../../common/realtime/EventHub.js').EventHub} deps.hub
   * @param {import('../../business/sessions/ISessionsService.js').ISessionsService} deps.service
   * @param {import('../../business/sessions/ClassSession.js').ClassSession} deps.session already checked: the professor's own
   * @param {string} deps.professorId
   */
  constructor({ res, hub, service, session, professorId }) {
    this.#res = res;
    this.#hub = hub;
    this.#service = service;
    this.#session = session;
    this.#professorId = professorId;
  }

  async start() {
    this.#res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // nginx: do not buffer the stream
    });
    this.#res.flushHeaders();
    this.#write('retry: 3000\n\n');

    this.#unsubscribe = this.#hub.subscribe(sessionTopic(this.#session.id), (event) => this.#onEvent(event));
    this.#heartbeat = setInterval(() => this.#write(': ping\n\n'), HEARTBEAT_MS);

    const { status, endTime, secondCheckAt } = this.#session;
    this.#send(SessionEventType.STATE, { status, endTime, secondCheckAt });
    if (status === SessionStatus.OPEN) await this.#refreshToken();
  }

  /** Called when the browser goes away. Safe to call twice. */
  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#unsubscribe?.();
    clearInterval(this.#heartbeat);
    clearTimeout(this.#refreshTimer);
  }

  /** @param {import('../../common/realtime/EventHub.js').HubEvent} event */
  #onEvent({ type, data }) {
    if (type === SessionEventType.TOKEN) {
      if (data.value === this.#lastToken) return; // already sent by this stream
      this.#lastToken = data.value;
      this.#scheduleRefresh(data.expiresAt);
    }
    if (type === SessionEventType.STATE && data.status !== SessionStatus.OPEN) clearTimeout(this.#refreshTimer);
    this.#send(type, data);
  }

  async #refreshToken() {
    if (this.#closed) return;
    try {
      const token = await this.#service.getCurrentToken(this.#session.id, this.#professorId);
      // A NEW token was already published through the hub (and sent by #onEvent); a still valid one is sent here.
      const value = token.qrText();
      if (value !== this.#lastToken) {
        this.#lastToken = value;
        this.#send(SessionEventType.TOKEN, { value, expiresAt: token.expiresAt(), seconds: token.lifetime });
      }
      this.#scheduleRefresh(token.expiresAt());
    } catch (err) {
      // Not open any more: the STATE event tells the page. Anything else: try again shortly.
      if (err?.code === DomainErrorCode.INVALID_STATE) return;
      console.error('QR refresh for the live stream failed:', err);
      this.#refreshTimer = setTimeout(() => this.#refreshToken(), RETRY_AFTER_ERROR_MS);
    }
  }

  /** @param {Date | string} expiresAt */
  #scheduleRefresh(expiresAt) {
    clearTimeout(this.#refreshTimer);
    if (this.#closed) return;
    const delay = Math.max(1000, new Date(expiresAt).getTime() - Date.now() + REFRESH_MARGIN_MS);
    this.#refreshTimer = setTimeout(() => this.#refreshToken(), delay);
  }

  #send(type, data) {
    this.#write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  #write(text) {
    if (!this.#closed && !this.#res.writableEnded) this.#res.write(text);
  }
}
