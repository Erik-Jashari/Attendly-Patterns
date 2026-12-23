// How the session page opens the program on the professor's laptop (laptop-helper/), so nothing is typed.

/** Set after the first successful connection: from then on, opening a session connects by itself. */
const USED_KEY = 'attendly_helper_used';
const triedKey = (sessionId) => `attendly_helper_tried_${sessionId}`;

/** The program is for Windows; phones and other systems only see that. */
export const canRunHelper = (userAgent = globalThis.navigator?.userAgent ?? '') => /Windows NT/.test(userAgent);

/** The program registers attendly:// links the first time it runs. */
export const helperLink = (code, origin) => `attendly://pair?code=${code}&server=${encodeURIComponent(origin)}`;

/** The program reads the code from its own file name, so opening the download is enough. */
export const helperDownloadName = (code) => `Attendly-${code}.exe`;

export const HELPER_FILE = '/AttendlyNdihmesi.exe';

/** Opens the installed program. Where it is not installed, the browser does nothing. */
export function openHelper(code) {
  const link = document.createElement('a');
  link.href = helperLink(code, window.location.origin);
  link.click();
}

/** Storage may be blocked: then the professor clicks the button each time. */
const read = (storage, key) => {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
};
const write = (storage, key) => {
  try {
    storage().setItem(key, '1');
  } catch {
    // see above
  }
};
const local = () => globalThis.localStorage;
const perTab = () => globalThis.sessionStorage;

/** The laptop is sending for this session. */
export function rememberHelper(sessionId, { used = local, tried = perTab } = {}) {
  write(used, USED_KEY);
  write(tried, triedKey(sessionId));
}

/**
 * Whether to connect without a click: this browser has done it before, and this session was neither connected
 * nor tried yet. So a program the professor closed stays closed.
 */
export function shouldConnectByItself(sessionId, { used = local, tried = perTab } = {}) {
  if (!read(used, USED_KEY) || read(tried, triedKey(sessionId))) return false;
  write(tried, triedKey(sessionId));
  return true;
}
