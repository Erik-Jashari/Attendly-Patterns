// Protects routes. Modules use requireRole(...roles) as middleware and currentUser(req) afterwards.
import { ForbiddenError, HttpError } from '../http/error-handler.js';
import { readToken } from './token.js';

/** The user from "Authorization: Bearer <token>", or 401. */
function authenticate(req) {
  const header = req.get('authorization') ?? '';
  const user = header.startsWith('Bearer ') ? readToken(header.slice(7)) : null;
  if (!user) throw new HttpError(401, 'Duhet të kyçeni.');
  return user;
}

export const AuthGuard = {
  /**
   * Only users with one of these roles. A user who still has to change the password
   * (account created or reset by an admin) gets 403 until they do.
   * @param {...string} roles
   */
  requireRole(...roles) {
    return (req, _res, next) => {
      const user = authenticate(req);
      if (user.mustChangePassword) {
        const error = new HttpError(403, 'Ndryshoni fjalëkalimin para se të vazhdoni.');
        error.reason = 'PASSWORD_CHANGE_REQUIRED';
        throw error;
      }
      if (!roles.includes(user.role)) throw new ForbiddenError();
      req.user = user;
      next();
    };
  },

  /** Any logged-in user, also one who still has to change the password (for the change itself). */
  requireLogin() {
    return (req, _res, next) => {
      req.user = authenticate(req);
      next();
    };
  },

  /** @returns {{id: string, role: string}} */
  currentUser(req) {
    const { id, role } = req.user;
    return { id, role };
  },

  /** Who is doing this and from where, for the audit log: {id, role, ip}. */
  actor(req) {
    return { ...this.currentUser(req), ip: req.ip ?? null };
  },
};
