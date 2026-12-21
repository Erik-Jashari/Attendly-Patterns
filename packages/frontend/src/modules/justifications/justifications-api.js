// Calls to /api/justifications. Errors are thrown with the server's message (Albanian).
import { apiFetch } from '../../common/auth.js';

async function request(path, options = {}, fallback = 'Kërkesa dështoi.') {
  let response;
  try {
    response = await apiFetch(`/api/justifications${path}`, options);
  } catch {
    throw new Error('Nuk ka lidhje me serverin.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? fallback);
  return body;
}

const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const id = (value) => encodeURIComponent(value);

/** The student's absences, each with `deadline`, `canJustify` and `justification` (or null). */
export function getMyAbsences() {
  return request('/mine');
}

/**
 * Sends a justification as a multipart form (the browser sets the boundary itself).
 * @param {string} recordId
 * @param {string} reason
 * @param {File | null} file optional PDF/JPG/PNG
 */
export function submitJustification(recordId, reason, file) {
  const form = new FormData();
  form.append('recordId', recordId);
  form.append('reason', reason);
  if (file) form.append('document', file);
  return request('', { method: 'POST', body: form }, 'Dërgimi dështoi.');
}

/** @param {'PENDING' | 'DECIDED'} status */
export function getJustifications(status) {
  return request(`?status=${status}`);
}

export function approveJustification(justificationId, comment) {
  return request(`/${id(justificationId)}/approve`, json(comment ? { comment } : {}), 'Pranimi dështoi.');
}

export function rejectJustification(justificationId, comment) {
  return request(`/${id(justificationId)}/reject`, json({ comment }), 'Refuzimi dështoi.');
}

/**
 * Opens the document in a new tab. The request needs the login token, so the file is fetched
 * here and shown from memory (a blob URL); the tab is opened first so popup blockers allow it.
 */
export async function openDocument(justificationId) {
  const tab = window.open('', '_blank');
  try {
    const response = await apiFetch(`/api/justifications/${id(justificationId)}/document`);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error ?? 'Dokumenti nuk u hap.');
    }
    const url = URL.createObjectURL(await response.blob());
    if (tab) tab.location.href = url;
    else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    tab?.close();
    throw err instanceof TypeError ? new Error('Nuk ka lidhje me serverin.') : err;
  }
}

/** "10.12.2026" for a session date (sent as UTC midnight of the local day). */
export function formatDay(value) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

/** "10.12.2026 14:05" in local time. */
export function formatDateTime(value) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "10:00" in local time. */
export function formatTime(value) {
  const d = new Date(value);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
