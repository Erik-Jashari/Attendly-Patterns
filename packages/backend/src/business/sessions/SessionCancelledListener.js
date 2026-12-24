/* eslint-disable no-unused-vars */

/**
 * «interface» Observer (design pattern): implemented by anyone who wants to know when a
 * session is cancelled, e.g. notifications, which tell the session's students not to come.
 * Register it with ISessionsService.addSessionCancelledListener() in app.js.
 */
export class SessionCancelledListener {
  /**
   * Called exactly once for each session that is cancelled.
   * @param {import('./ClassSession.js').ClassSession} session the session, already CANCELLED
   * @returns {Promise<void> | void}
   */
  onSessionCancelled(session) {
    throw new Error('Not implemented');
  }
}
