// sessions module: constants shared by backend and frontend.

/** @typedef {'SCHEDULED' | 'OPEN' | 'CLOSED' | 'CANCELLED'} SessionStatusValue */

/**
 * States of a ClassSession: SCHEDULED → OPEN → CLOSED, or SCHEDULED → CANCELLED.
 * CLOSED and CANCELLED are final. The allowed moves are defined by the State classes
 * in backend/src/business/sessions (ScheduledState, OpenState, ClosedState, CancelledState).
 */
export const SessionStatus = Object.freeze({
  SCHEDULED: 'SCHEDULED',
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  CANCELLED: 'CANCELLED',
});

/** ISO weekdays used by the timetable: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = Object.freeze([
  { value: 1, label: 'E hënë' },
  { value: 2, label: 'E martë' },
  { value: 3, label: 'E mërkurë' },
  { value: 4, label: 'E enjte' },
  { value: 5, label: 'E premte' },
  { value: 6, label: 'E shtunë' },
  { value: 7, label: 'E diel' },
]);

/**
 * Live events of one session (Server-Sent Events, GET /api/sessions/:id/events).
 * Published by the sessions and attendance modules, relayed to the professor's open pages.
 *  - STATE      { status, endTime }        the session was opened, closed, cancelled or extended
 *  - TOKEN      { value, expiresAt }       a new QR code is valid
 *  - ATTENDANCE { studentId?, status?, absences? }  a record was created or changed
 *  - FLAGGED    { studentId, reason }      a suspicious scan attempt
 */
export const SessionEventType = Object.freeze({
  STATE: 'state',
  TOKEN: 'token',
  ATTENDANCE: 'attendance',
  FLAGGED: 'flagged',
});

/** The event topic of a session, e.g. "session:abc". @param {string} sessionId */
export const sessionTopic = (sessionId) => `session:${sessionId}`;
