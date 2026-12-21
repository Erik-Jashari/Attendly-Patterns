// Calls to /api/notifications: the logged-in user's own notifications (any role).
import { apiFetch } from '../auth.js';

async function request(path, options = {}) {
  let response;
  try {
    response = await apiFetch(`/api/notifications${path}`, options);
  } catch {
    throw new Error('Nuk ka lidhje me serverin.');
  }
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'Kërkesa dështoi.');
  return body;
}

/**
 * @returns {Promise<{unread: number, emailNotifications: boolean,
 *   items: Array<{id: string, type: string, title: string, body: string, link: string | null, readAt: string | null, createdAt: string}>}>}
 */
export function getNotifications() {
  return request('?limit=30');
}

export function markRead(id) {
  return request(`/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export function markAllRead() {
  return request('/read-all', { method: 'POST' });
}

export function setEmailNotifications(enabled) {
  return request('/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emailNotifications: enabled }),
  });
}

/** "19.12. 14:05", or "sot 14:05" for today. */
export function formatWhen(value) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? `sot ${time}` : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${time}`;
}
