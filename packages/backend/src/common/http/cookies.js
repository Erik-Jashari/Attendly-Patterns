// Reads cookies from the request. Express does not parse them, and one small helper is all we need
// (the refresh-token cookie and the external-login state cookie).

/**
 * @param {import('express').Request} req
 * @param {string} name
 * @returns {string | null}
 */
export function readCookie(req, name) {
  const header = req.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}
