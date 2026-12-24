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

/** A code for the program on the professor's laptop. @returns {Promise<{code: string, expiresAt: string}>} */
export function offerHelperPairing(sessionId) {
  return request(sessionUrl(sessionId, '/helper-code'), { method: 'POST' }, 'Lidhja dështoi.');
}

/** @returns {Promise<{broadcasting: boolean, codeWaiting: boolean}>} */
export function getHelperStatus(sessionId) {
  return request(sessionUrl(sessionId, '/helper'));
}

/**
 * Bluetooth evidence, only for students whose phone reported.
 * @returns {Promise<Array<{studentId: string, level: 'STRONG' | 'SOME' | 'CLASSMATES' | 'NONE',
 *   signalDbm: number | null, classmates: number}>>}
 */
export function getProximity(sessionId) {
  return request(sessionUrl(sessionId, '/proximity'));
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

/** The professor's decision on a scan that waits for review. @param {'CONFIRMED' | 'REJECTED'} decision (REJECTED needs a note) */
export function reviewRecord(recordId, decision, note) {
  return request(`/api/attendance/records/${encodeURIComponent(recordId)}/review`, json('POST', { decision, note }), 'Shqyrtimi dështoi.');
}

/**
 * The students the logged-in professor banned from their sessions of the course.
 * @returns {Promise<Array<{courseId: string, courseCode: string, professorId: string, professor: string,
 *   studentId: string, reason: string, createdAt: string}>>}
 */
export function getBans(courseId) {
  return request(`/api/attendance/courses/${encodeURIComponent(courseId)}/bans`);
}

/** Every ban of one student, in the same form (admin). */
export function getStudentBans(studentId) {
  return request(`/api/attendance/students/${encodeURIComponent(studentId)}/bans`);
}

export function banStudent(courseId, studentId, reason) {
  return request(`/api/attendance/courses/${encodeURIComponent(courseId)}/bans`, json('POST', { studentId, reason }));
}

export async function liftBan({ courseId, professorId, studentId }) {
  const path = [courseId, 'bans', professorId, studentId].map(encodeURIComponent).join('/');
  await request(`/api/attendance/courses/${path}`, { method: 'DELETE' });
}

/** Whether the logged-in student is marked as behind on payment. @returns {Promise<boolean>} */
export async function isPaymentOverdue() {
  return (await request('/api/attendance/payment')).paymentOverdue;
}

/** The names to call now (at most a few). @returns {Promise<Array<{recordId: string, student: {firstName: string, lastName: string}}>>} */
export function pickSpotCheck(sessionId) {
  return request(sessionUrl(sessionId, '/spot-check'), { method: 'POST' });
}

/** @param {boolean} answered false = the student did not answer and is marked absent */
export async function answerSpotCheck(recordId, answered) {
  await request(`/api/attendance/records/${encodeURIComponent(recordId)}/spot-check`, json('POST', { answered }));
}

/** A one-time value that the next scan must sign; valid for 30 seconds. @returns {Promise<string>} */
export async function getScanChallenge() {
  return (await request('/api/attendance/challenge', { method: 'POST' }, 'Skanimi dështoi.')).challenge;
}

/**
 * What the student must confirm before scanning.
 * @returns {Promise<{action: 'NONE' | 'REGISTER' | 'CONFIRM', options?: object}>}
 */
export function startPasskey() {
  return request('/api/attendance/passkey/start', { method: 'POST' }, 'Konfirmimi dështoi.');
}

/** The first confirmation, with a new passkey. @returns {Promise<string>} the value the next scan must carry */
export async function registerPasskey(body) {
  return (await request('/api/attendance/passkey/register', json('POST', body), 'Konfirmimi dështoi.')).verification;
}

/** A confirmation with the existing passkey. @returns {Promise<string>} the value the next scan must carry */
export async function confirmPasskey(body) {
  return (await request('/api/attendance/passkey/confirm', json('POST', body), 'Konfirmimi dështoi.')).verification;
}

/**
 * @param {string} token the QR value
 * @param {{challenge: string, publicKey?: string, signature?: string, verification?: string | null,
 *   location: {latitude: number, longitude: number, accuracy: number} | null}} origin
 * @returns {Promise<{status: 'PRESENT' | 'LATE', reviewStatus: 'PENDING' | null}>} rejects with a message in Albanian (and `reason`)
 */
export function sendScan(token, { challenge, publicKey, signature, verification, location }) {
  const body = { token, challenge, location, publicKey, signature, verification };
  return request('/api/attendance/scan', json('POST', body), 'Skanimi dështoi.');
}

/** What this student's phone broadcasts after a scan. @returns {Promise<{code: string, broadcastMs: number}>} */
export function getPeerCode(sessionId) {
  return request(sessionUrl(sessionId, '/proximity/code'), json('POST', {}));
}

/** The Bluetooth codes the app heard after a scan (the server answers with nothing). */
export async function sendProximity(sessionId, report) {
  await request(sessionUrl(sessionId, '/proximity'), json('POST', report));
}
