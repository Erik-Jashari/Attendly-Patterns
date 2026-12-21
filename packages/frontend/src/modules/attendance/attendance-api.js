import { apiFetch } from '../../common/auth.js';

/** Sends a request and returns the JSON body, or throws an Error with the server's message (in Albanian). */
async function request(url, options = {}, fallback = 'Kërkesa dështoi.') {
  let response;
  try {
    response = await apiFetch(url, options);
  } catch {
    throw new Error('Nuk ka lidhje me serverin.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ?? fallback), { reason: body.reason, status: response.status });
  return body;
}

const json = (method, body) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const sessionUrl = (sessionId, rest = '') => `/api/attendance/sessions/${encodeURIComponent(sessionId)}${rest}`;

/**
 * The records of one of the professor's sessions, in scan order.
 * @returns {Promise<Array<{id: string, status: string, scannedAt: string, student: {firstName: string, lastName: string}}>>}
 */
export function getSessionRecords(sessionId) {
  return request(sessionUrl(sessionId));
}

/**
 * Every enrolled student of the session with their record (null = not marked yet).
 * @returns {Promise<Array<{student: {id: string, firstName: string, lastName: string, studentNumber: string | null},
 *   record: null | {id: string, status: string, method: string, scannedAt: string | null, note: string | null,
 *   markedBy: {firstName: string, lastName: string} | null}}>>}
 */
export function getSessionRoster(sessionId) {
  return request(sessionUrl(sessionId, '/roster'));
}

/** Scan attempts of the session that look like cheating, newest first. */
export function getFlaggedAttempts(sessionId) {
  return request(sessionUrl(sessionId, '/flagged'));
}

/** The professor marks a student who has no record yet. */
export function markStudent(sessionId, studentId, status, note) {
  return request(sessionUrl(sessionId, '/records'), json('POST', { studentId, status, note }), 'Shënimi dështoi.');
}

/** The professor changes an existing record. */
export function changeRecord(recordId, status, note) {
  return request(`/api/attendance/records/${encodeURIComponent(recordId)}`, json('PATCH', { status, note }), 'Ndryshimi dështoi.');
}

/**
 * @param {string} token the QR value
 * @param {{deviceId: string | null, location: {latitude: number, longitude: number, accuracy: number} | null}} origin
 * @returns {Promise<{status: 'PRESENT' | 'LATE'}>} rejects with a message in Albanian (and `reason`)
 */
export function sendScan(token, { deviceId, location }) {
  const body = { token, location };
  if (deviceId) body.deviceId = deviceId;
  return request('/api/attendance/scan', json('POST', body), 'Skanimi dështoi.');
}
