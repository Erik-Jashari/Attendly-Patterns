// Calls to /api/admin (administrators only), plus small helpers the admin pages share.
import { UserRole } from '@attendly/shared';
import { apiFetch } from '../auth.js';

export const ROLE_LABELS = {
  [UserRole.STUDENT]: 'Student',
  [UserRole.PROFESSOR]: 'Profesor',
  [UserRole.ADMIN]: 'Administrator',
};

/** Drops empty values, so they are not sent as "?role=". */
function query(params = {}) {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '');
  return entries.length ? `?${new URLSearchParams(entries)}` : '';
}

async function request(path, { method = 'GET', body, csv } = {}) {
  const headers = {};
  let payload;
  if (csv !== undefined) {
    headers['Content-Type'] = 'text/csv';
    payload = csv;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let response;
  try {
    response = await apiFetch(`/api/admin${path}`, { method, headers, body: payload });
  } catch {
    throw new Error('Nuk ka lidhje me serverin.');
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? 'Veprimi dështoi.');
  return data;
}

const id = (value) => encodeURIComponent(value);

export const adminApi = {
  listUsers: (params) => request(`/users${query(params)}`),
  createUser: (body) => request('/users', { method: 'POST', body }),
  updateUser: (userId, body) => request(`/users/${id(userId)}`, { method: 'PATCH', body }),
  setUserActive: (userId, active) => request(`/users/${id(userId)}/${active ? 'activate' : 'deactivate'}`, { method: 'POST' }),
  resetPassword: (userId) => request(`/users/${id(userId)}/reset-password`, { method: 'POST' }),
  unlockUser: (userId) => request(`/users/${id(userId)}/unlock`, { method: 'POST' }),
  resetDevice: (userId) => request(`/users/${id(userId)}/reset-device`, { method: 'POST' }),
  resetMfa: (userId) => request(`/users/${id(userId)}/reset-mfa`, { method: 'POST' }),
  unlinkIdentity: (userId, provider) => request(`/users/${id(userId)}/identities/${id(provider)}`, { method: 'DELETE' }),
  importStudents: (csv, withPasswords) => request(`/users/import${query({ passwords: withPasswords })}`, { method: 'POST', csv }),

  /** @returns {Promise<{changed: number, unchanged: number, errors: object[]}>} with preview nothing is saved */
  importPaymentMarks: (csv, { overdue, preview }) => request(`/users/payment-marks${query({ overdue, preview })}`, { method: 'POST', csv }),

  listCourses: () => request('/courses'),
  createCourse: (body) => request('/courses', { method: 'POST', body }),
  updateCourse: (courseId, body) => request(`/courses/${id(courseId)}`, { method: 'PATCH', body }),
  listEnrollments: (courseId) => request(`/courses/${id(courseId)}/enrollments`),
  enroll: (courseId, identifiers) => request(`/courses/${id(courseId)}/enrollments`, { method: 'POST', body: { identifiers } }),
  importEnrollments: (courseId, csv) => request(`/courses/${id(courseId)}/enrollments/import`, { method: 'POST', csv }),
  dropStudent: (courseId, studentId) => request(`/courses/${id(courseId)}/enrollments/${id(studentId)}`, { method: 'DELETE' }),

  listLocations: () => request('/locations'),
  saveLocation: (locationId, body) =>
    request(locationId ? `/locations/${id(locationId)}` : '/locations', { method: locationId ? 'PUT' : 'POST', body }),
  deleteLocation: (locationId) => request(`/locations/${id(locationId)}`, { method: 'DELETE' }),

  listRooms: () => request('/rooms'),
  saveRoom: (roomId, body) => request(roomId ? `/rooms/${id(roomId)}` : '/rooms', { method: roomId ? 'PUT' : 'POST', body }),
  deleteRoom: (roomId) => request(`/rooms/${id(roomId)}`, { method: 'DELETE' }),

  listDepartments: () => request('/departments'),
  saveDepartment: (departmentId, body) =>
    request(departmentId ? `/departments/${id(departmentId)}` : '/departments', { method: departmentId ? 'PUT' : 'POST', body }),
  deleteDepartment: (departmentId) => request(`/departments/${id(departmentId)}`, { method: 'DELETE' }),
  saveYear: (yearId, body) =>
    request(yearId ? `/years/${id(yearId)}` : '/years', { method: yearId ? 'PUT' : 'POST', body }),
  deleteYear: (yearId) => request(`/years/${id(yearId)}`, { method: 'DELETE' }),
  saveDirection: (directionId, body) =>
    request(directionId ? `/directions/${id(directionId)}` : '/directions', { method: directionId ? 'PUT' : 'POST', body }),
  deleteDirection: (directionId) => request(`/directions/${id(directionId)}`, { method: 'DELETE' }),
  listGroups: () => request('/groups'),
  saveGroup: (groupId, body) =>
    request(groupId ? `/groups/${id(groupId)}` : '/groups', { method: groupId ? 'PUT' : 'POST', body }),
  deleteGroup: (groupId) => request(`/groups/${id(groupId)}`, { method: 'DELETE' }),

  listSemesters: () => request('/semesters'),
  saveSemester: (semesterId, body) =>
    request(semesterId ? `/semesters/${id(semesterId)}` : '/semesters', { method: semesterId ? 'PUT' : 'POST', body }),
  deleteSemester: (semesterId) => request(`/semesters/${id(semesterId)}`, { method: 'DELETE' }),

  searchAudit: (params) => request(`/audit${query(params)}`),
};

/** Lets the browser save `text` as a file (e.g. the temporary passwords of an import). */
export function downloadText(filename, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  URL.revokeObjectURL(url);
}

/** "2026-12-19T10:00:00Z" → "19.12.2026 11:00" (local time; browsers lack a full Albanian locale). */
export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  const two = (n) => String(n).padStart(2, '0');
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** A DATE column ("2026-10-01T00:00:00.000Z") as "2026-10-01" (what <input type="date"> needs). */
export function isoDay(value) {
  return value ? String(value).slice(0, 10) : '';
}

/** A DATE column as "01.10.2026", for reading. */
export function formatDay(value) {
  return isoDay(value).split('-').reverse().join('.');
}
