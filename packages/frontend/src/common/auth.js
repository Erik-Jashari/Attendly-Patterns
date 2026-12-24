// The login session in the browser.
//  - The access token (15 min) is kept in memory only: an XSS attack cannot read it from localStorage.
//  - The refresh token is an httpOnly cookie that only the browser sends, only to /api/auth.
// After a page reload refreshSession() gets a new access token with the cookie.

/** @typedef {{id: string, firstName: string, lastName: string, email: string, role: string, staffType: string, mustChangePassword: boolean}} AuthUser */
/** @typedef {{token: string, user: AuthUser}} AuthSession */
/** The password was right, but a 2FA code comes next. setup = the authenticator app is not set up yet. */
/** @typedef {{mfaRequired: true, setup: boolean, mfaToken: string}} MfaChallenge */

/** @type {AuthSession | null} */
let session = null;
const listeners = new Set();

function setSession(next) {
  session = next;
  for (const listener of listeners) listener(next);
}

/** @returns {AuthSession | null} */
export function getAuth() {
  return session;
}

/** Calls `listener` whenever the user logs in or out. @returns {() => void} unsubscribe */
export function onAuthChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function postJson(url, body, headers = {}) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error('Nuk ka lidhje me serverin.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? 'Veprimi dështoi.');
  return data;
}

/**
 * POST that answers with a session ({token, user}) and stores it, or with the 2FA challenge
 * (returned as is: no session yet). @returns {Promise<AuthSession | MfaChallenge>}
 */
async function startSession(url, body, headers) {
  const data = await postJson(url, body, headers);
  if (!data.mfaRequired) setSession(data);
  return data;
}

/** @returns {Promise<AuthSession | MfaChallenge>} */
export function login(email, password) {
  return startSession('/api/auth/login', { email, password });
}

let refreshing = null;

/**
 * A new access token from the refresh cookie (page load, or an expired token).
 * Parallel callers share one request. @returns {Promise<AuthSession | null>} null = not logged in
 */
export function refreshSession() {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function doRefresh() {
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await fetch('/api/auth/refresh', { method: 'POST' });
    } catch {
      return null;
    }
    if (response.status === 204) return null; // no refresh cookie: not logged in
    if (response.ok) {
      const data = await response.json();
      setSession(data);
      return data;
    }
    if (response.status !== 401) return null;
    // Another tab may have rotated the cookie a moment ago: try once more with the new cookie.
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return null;
}

export async function logout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // logged out locally anyway
  }
  setSession(null);
  window.location.assign('/');
}

/** fetch() with the login token. An expired token is refreshed once; if that fails, the user is logged out. */
export async function apiFetch(url, { headers, ...options } = {}) {
  const send = () => fetch(url, { ...options, headers: { ...headers, Authorization: `Bearer ${session?.token}` } });
  let response = await send();
  if (response.status !== 401) return response;

  if (!(await refreshSession())) {
    setSession(null);
    return response;
  }
  response = await send();
  if (response.status === 401) setSession(null);
  return response;
}

// ---------- passwords ----------

/** Also logs out the other devices; this browser gets a new session. */
export function changePassword(currentPassword, newPassword) {
  return startSession(
    '/api/auth/change-password',
    { currentPassword: currentPassword || undefined, newPassword },
    { Authorization: `Bearer ${session?.token}` },
  );
}

/** @returns {Promise<string>} the message to show (the same whether or not the email exists) */
export async function requestPasswordReset(email) {
  return (await postJson('/api/auth/forgot-password', { email })).message;
}

export async function resetPassword(token, newPassword) {
  await postJson('/api/auth/reset-password', { token, newPassword });
}

// ---------- two-factor login (authenticator app) ----------

/** First login of an account that must use 2FA: the secret to add to the app. @returns {Promise<{secret: string, otpauthUrl: string}>} */
export function beginMfaSetup(mfaToken) {
  return postJson('/api/auth/mfa/setup', { mfaToken });
}

/** The code from the app; on success the session starts. */
export function completeMfa(mfaToken, code) {
  return startSession('/api/auth/mfa', { mfaToken, code });
}

async function mfaRequest(path, body) {
  const response = await apiFetch(`/api/auth/mfa${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? 'Veprimi dështoi.');
  return data;
}

/** @returns {Promise<{available: boolean, required: boolean, enabled: boolean}>} */
export const getMfaStatus = () => mfaRequest('');
/** @returns {Promise<{secret: string, otpauthUrl: string}>} */
export const startMfaEnrollment = () => mfaRequest('/enroll', {});
export const confirmMfaEnrollment = (code) => mfaRequest('/enroll/confirm', { code });
export const disableMfa = (password, code) => mfaRequest('/disable', { password, code });

// ---------- Microsoft / Google ----------

/** @returns {Promise<{name: string, label: string}[]>} the enabled providers ([] if none or offline) */
export async function getLoginProviders() {
  try {
    const response = await fetch('/api/auth/providers');
    return response.ok ? await response.json() : [];
  } catch {
    return [];
  }
}

/** The page that starts the provider's login (a full page navigation, not fetch). */
export function externalLoginUrl(providerName) {
  return `/api/auth/${encodeURIComponent(providerName)}/start`;
}

let exchanging = null;

/** Exchanges the one-time ?login_code from the provider redirect for a session (only once). */
export function completeExternalLogin(code) {
  exchanging ??= startSession('/api/auth/exchange', { code });
  return exchanging;
}

/**
 * Reads ?login_code / ?login_error (back from Microsoft/Google) and ?reset_token (email link),
 * then removes them from the address bar so they are not bookmarked or shared.
 * @returns {{code: string | null, error: string | null, resetToken: string | null}}
 */
export function takeUrlLoginParams() {
  const params = new URLSearchParams(window.location.search);
  const result = {
    code: params.get('login_code'),
    error: params.get('login_error'),
    resetToken: params.get('reset_token'),
  };
  if (result.code || result.error || result.resetToken) {
    window.history.replaceState(null, '', window.location.pathname);
  }
  return result;
}
