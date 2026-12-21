import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

/** Access tokens are short-lived; the browser gets a new one with its refresh token (httpOnly cookie). */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/** Between the right password and the 2FA code: 5 minutes to type the code. */
export const MFA_TOKEN_TTL_SECONDS = 5 * 60;
/** A separate audience, so an MFA token is never accepted as an access token (and the other way round). */
const MFA_AUDIENCE = 'attendly-mfa';

/**
 * @param {{id: string, role: string, mustChangePassword?: boolean}} user
 * @returns {string} a JWT valid for 15 minutes
 */
export function createToken({ id, role, mustChangePassword = false }) {
  const payload = { id, role };
  if (mustChangePassword) payload.pwc = true; // only POST /api/auth/change-password accepts it
  return jwt.sign(payload, env.jwtSecret, { expiresIn: ACCESS_TOKEN_TTL_SECONDS });
}

/**
 * @returns {{id: string, role: string, mustChangePassword: boolean} | null}
 *   null if the token is missing, forged or expired
 */
export function readToken(token) {
  try {
    const { id, role, pwc, aud } = jwt.verify(token, env.jwtSecret);
    if (aud !== undefined || typeof id !== 'string' || typeof role !== 'string') return null;
    return { id, role, mustChangePassword: pwc === true };
  } catch {
    return null;
  }
}

/**
 * Proof that the password was right, waiting for the 2FA code. Not a login: it opens nothing but
 * the /api/auth/mfa endpoints.
 * @param {{userId: string, method: string, setup: boolean}} claims setup = the user must first add Attendly to an app
 */
export function createMfaToken({ userId, method, setup }) {
  return jwt.sign({ uid: userId, method, setup: Boolean(setup) }, env.jwtSecret, {
    audience: MFA_AUDIENCE,
    expiresIn: MFA_TOKEN_TTL_SECONDS,
  });
}

/** @returns {{userId: string, method: string, setup: boolean} | null} null if forged, expired or not an MFA token */
export function readMfaToken(token) {
  try {
    const { uid, method, setup } = jwt.verify(token, env.jwtSecret, { audience: MFA_AUDIENCE });
    return typeof uid === 'string' ? { userId: uid, method: String(method ?? 'password'), setup: setup === true } : null;
  } catch {
    return null;
  }
}
