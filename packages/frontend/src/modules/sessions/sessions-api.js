// Calls to the sessions API (/api/sessions). Errors are thrown with the server's message (Albanian).
import { apiFetch } from '../../common/auth.js';

async function request(method, path, body) {
  let response;
  try {
    response = await apiFetch(`/api/sessions${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Nuk ka lidhje me serverin.');
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error ?? 'Kërkesa dështoi.');
    error.status = response.status; // e.g. 409 = the session is no longer open
    throw error;
  }
  return data;
}

const id = (value) => encodeURIComponent(value);

/**
 * @typedef {object} Session
 * @property {string} id
 * @property {string} courseCode
 * @property {string} courseName
 * @property {string} startTime ISO
 * @property {string} endTime ISO
 * @property {{name: string} | null} room
 * @property {{id: string, name: string, direction: string | null}[]} groups none = the whole course
 * @property {'SCHEDULED' | 'OPEN' | 'CLOSED' | 'CANCELLED'} status
 * @property {string | null} cancelReason
 * @property {number | null} enrolledCount the students of its groups, only in getMySessions
 * @property {object | null} security the settings it was opened with (level, twoCodes, scanMinutes, …)
 * @property {string | null} openedAt ISO
 * @property {string | null} secondCheckAt ISO
 */

// ---------- professor ----------

/** @param {string} date YYYY-MM-DD @returns {Promise<Session[]>} */
export function getMySessions(date) {
  return request('GET', `/mine?date=${id(date)}`);
}

export function openSession(sessionId) {
  return request('POST', `/${id(sessionId)}/open`);
}

export function closeSession(sessionId) {
  return request('POST', `/${id(sessionId)}/close`);
}

/** Professor of the session or admin; only a SCHEDULED session. */
export function cancelSession(sessionId, reason) {
  return request('POST', `/${id(sessionId)}/cancel`, { reason });
}

/** Moves the end time later by `minutes` (5–120). */
export function extendSession(sessionId, minutes) {
  return request('POST', `/${id(sessionId)}/extend`, { minutes });
}

/**
 * The current QR code of an OPEN session (the server changes it every 5, 10 or 30 s).
 * @returns {Promise<{value: string, expiresAt: string, seconds: number}>}
 */
export function getCurrentQr(sessionId) {
  return request('GET', `/${id(sessionId)}/qr`);
}

/** Starts the second check now instead of at its random moment. */
export function startSecondCheck(sessionId) {
  return request('POST', `/${id(sessionId)}/second-check`);
}

/** @returns {Promise<{studentIds: string[]}>} who confirmed in the second check */
export function getSecondCheck(sessionId) {
  return request('GET', `/${id(sessionId)}/second-check`);
}

/** The professor's courses with their scanning rules and absence limits. */
export function getCourseSecurities() {
  return request('GET', '/security');
}

/** @param {{level: string, overrides: object, absenceLimit: string, ownMaxAbsences: number | null}} choice */
export function saveCourseSecurity(courseId, choice) {
  return request('PUT', `/security/${id(courseId)}`, choice);
}

// ---------- admin ----------

export const timetableApi = {
  list: (semesterId) => request('GET', `/timetable?semesterId=${id(semesterId)}`),
  save: (slotId, body) => (slotId ? request('PUT', `/timetable/${id(slotId)}`, body) : request('POST', '/timetable', body)),
  remove: (slotId) => request('DELETE', `/timetable/${id(slotId)}`),
  /** @param {{weekday: number, startTime: string, endTime: string, roomId: string, from: string, weeks: number | null}} body */
  move: (slotId, body) => request('POST', `/timetable/${id(slotId)}/move`, body),
  /** @returns {Promise<Session[]>} */
  sessions: ({ from, to, courseId }) =>
    request('GET', `/?from=${id(from)}&to=${id(to)}${courseId ? `&courseId=${id(courseId)}` : ''}`),
  createSession: (body) => request('POST', '/', body),
  cancel: cancelSession,
};
