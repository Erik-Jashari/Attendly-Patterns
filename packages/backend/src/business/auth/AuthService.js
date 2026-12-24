import bcrypt from 'bcryptjs';
import { createMfaToken } from '../../common/auth/token.js';
import {
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  UnauthenticatedError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { AccountLockedError } from './AccountLockedError.js';
import { PasswordPolicy } from './PasswordPolicy.js';
import { randomToken, sha256 } from './secure-random.js';

const WRONG_CREDENTIALS = 'Email ose fjalëkalim i gabuar.';
const DEACTIVATED = 'Llogaria juaj është çaktivizuar. Kontaktoni administratën.';

/**
 * Password login and everything around it: lockout, logout, refresh, change and reset password.
 * External logins (Microsoft/Google) are in ExternalLoginService, which ends with finishLogin() here.
 * The second factor (authenticator code) is in MfaService.
 */
export class AuthService {
  static MAX_FAILED_LOGINS = 5;
  static LOCK_MS = 15 * 60 * 1000;
  static RESET_LINK_TTL_MS = 30 * 60 * 1000;
  static #BCRYPT_COST = 12;
  /** Compared against when the email is unknown, so the answer takes as long as for a real user. */
  static #DUMMY_HASH = bcrypt.hashSync('attendly-timing-dummy', 10);

  #users;
  #tokens;
  #resetTokens;
  #audit;
  #emailSender;
  #policy;
  #publicUrl;
  #mfaRequiredRoles;
  #now;

  /**
   * @param {object} deps
   * @param {import('../../data/auth/UserRepository.js').UserRepository} deps.users
   * @param {import('./TokenService.js').TokenService} deps.tokens
   * @param {import('../../data/auth/PasswordResetTokenRepository.js').PasswordResetTokenRepository} deps.resetTokens
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   * @param {{send(message: {to: string, subject: string, text: string}): Promise<void>}} deps.emailSender
   * @param {string} deps.publicUrl the app's address, for the link in the reset email
   * @param {PasswordPolicy} [deps.policy]
   * @param {string[]} [deps.mfaRequiredRoles] roles that must use 2FA even before they set it up
   * @param {() => Date} [deps.now]
   */
  constructor({
    users,
    tokens,
    resetTokens,
    audit,
    emailSender,
    publicUrl,
    policy = new PasswordPolicy(),
    mfaRequiredRoles = [],
    now = () => new Date(),
  }) {
    this.#users = users;
    this.#tokens = tokens;
    this.#resetTokens = resetTokens;
    this.#audit = audit;
    this.#emailSender = emailSender;
    this.#publicUrl = publicUrl;
    this.#policy = policy;
    this.#mfaRequiredRoles = mfaRequiredRoles;
    this.#now = now;
  }

  /**
   * Pre: none. Post: on success the user's failure counter is reset and a new session exists, or,
   * when 2FA applies, an MFA challenge (see finishLogin).
   * Wrong passwords are counted; the fifth one in a row locks the account for 15 minutes.
   * @throws {UnauthenticatedError} wrong email or password (the same message for both)
   * @throws {AccountLockedError} @throws {ForbiddenError} deactivated account
   */
  async login(email, password, ip = null) {
    const normalized = email.trim().toLowerCase();
    const user = await this.#users.findByEmail(normalized);

    if (!user?.passwordHash) {
      await bcrypt.compare(password, AuthService.#DUMMY_HASH);
      await this.#audit.record({ action: AuditAction.LOGIN_FAILED, details: { email: normalized }, ip });
      throw new UnauthenticatedError(WRONG_CREDENTIALS);
    }
    if (user.lockedUntil && user.lockedUntil > this.#now()) throw new AccountLockedError(user.lockedUntil);

    if (!(await bcrypt.compare(password, user.passwordHash))) {
      await this.#registerFailure(user, ip);
      throw new UnauthenticatedError(WRONG_CREDENTIALS);
    }
    // Checked only after the right password, so a stranger cannot find out the account exists.
    if (!user.isActive) throw new ForbiddenError(DEACTIVATED);

    return this.finishLogin(user, ip, 'password');
  }

  /**
   * The end of every first factor (password, Microsoft/Google). With 2FA on, or required for the role,
   * there is no session yet: the answer is { mfaRequired, mfaToken, setup } and MfaService.complete()
   * starts the session after the code. setup = the user must first add Attendly to an authenticator app.
   */
  async finishLogin(user, ip, method) {
    if (!user.isActive) throw new ForbiddenError(DEACTIVATED);
    if (user.totpEnabled || this.#mfaRequiredRoles.includes(user.role)) {
      const setup = !user.totpEnabled;
      return { mfaRequired: true, setup, mfaToken: createMfaToken({ userId: user.id, method, setup }) };
    }
    return this.startSession(user, ip, method);
  }

  /**
   * Ends every successful login (password or external): new tokens, audit entry.
   * @returns {Promise<{accessToken: string, refreshToken: string, refreshExpiresAt: Date, user: object}>}
   */
  async startSession(user, ip, method) {
    if (!user.isActive) throw new ForbiddenError(DEACTIVATED);
    await this.#users.recordSuccessfulLogin(user.id, this.#now());
    await this.#audit.record({ action: AuditAction.LOGIN, actorId: user.id, details: { method }, ip });
    const tokens = await this.#tokens.issue(user);
    return { ...tokens, user: AuthService.publicUser(user) };
  }

  /** A new access token for the refresh-token cookie (and a new refresh token). */
  async refresh(refreshToken, ip = null) {
    const { user, ...tokens } = await this.#tokens.rotate(refreshToken, ip);
    return { ...tokens, user: AuthService.publicUser(user) };
  }

  async logout(refreshToken, ip = null) {
    const userId = await this.#tokens.revoke(refreshToken);
    if (userId) await this.#audit.record({ action: AuditAction.LOGOUT, actorId: userId, ip });
  }

  /**
   * Pre: the user is logged in. A user without a password (external login only) sets a first one.
   * Post: the new password is saved, mustChangePassword is false, every other session is logged out,
   * and a new session is returned for this browser.
   */
  async changePassword(userId, currentPassword, newPassword, ip = null) {
    const user = await this.#users.findById(userId);
    if (!user) throw new NotFoundError('Përdoruesi nuk u gjet.');
    if (user.passwordHash && !(await bcrypt.compare(currentPassword ?? '', user.passwordHash))) {
      throw new UnauthenticatedError('Fjalëkalimi aktual është i gabuar.');
    }
    if (currentPassword && currentPassword === newPassword) {
      throw new InvalidInputError('Fjalëkalimi i ri duhet të jetë i ndryshëm nga ai aktual.');
    }
    const updated = await this.#setPassword(user, newPassword);
    await this.#audit.record({ action: AuditAction.PASSWORD_CHANGED, actorId: user.id, entityType: 'User', entityId: user.id, ip });
    return this.startSession(updated, ip, 'password_change');
  }

  /**
   * Sends a reset link if the email belongs to an active account. The caller always gets the same
   * answer, so this cannot be used to find out which emails have an account.
   */
  async requestPasswordReset(email, ip = null) {
    const user = await this.#users.findByEmail(email.trim().toLowerCase());
    if (!user?.isActive) return;

    const now = this.#now();
    await this.#resetTokens.invalidateForUser(user.id, now);
    const raw = randomToken();
    await this.#resetTokens.create({
      userId: user.id,
      tokenHash: sha256(raw),
      expiresAt: new Date(now.getTime() + AuthService.RESET_LINK_TTL_MS),
    });
    await this.#emailSender.send({
      to: user.email,
      subject: 'Attendly: ndryshimi i fjalëkalimit',
      text:
        `Përshëndetje ${user.firstName},\n\n` +
        `Për të vendosur një fjalëkalim të ri, hapni këtë link (vlen 30 minuta):\n` +
        `${this.#publicUrl}/?reset_token=${raw}\n\n` +
        'Nëse nuk e keni kërkuar ju, injorojeni këtë email.',
    });
    await this.#audit.record({ action: AuditAction.PASSWORD_RESET_REQUESTED, actorId: user.id, ip });
  }

  /** Pre: a reset link that is unused and not expired. Post: new password; every session logged out. */
  async resetPassword(rawToken, newPassword, ip = null) {
    const invalid = new InvalidInputError('Linku për ndryshimin e fjalëkalimit nuk vlen më. Kërkoni një të ri.');
    const row = rawToken ? await this.#resetTokens.findByHash(sha256(rawToken)) : null;
    if (!row || row.usedAt || row.expiresAt <= this.#now()) throw invalid;

    const user = await this.#users.findById(row.userId);
    if (!user?.isActive) throw invalid;
    this.#policy.check(newPassword, user); // before using the link, so a weak password does not waste it
    if (!(await this.#resetTokens.markUsed(row.id, this.#now()))) throw invalid;

    await this.#setPassword(user, newPassword);
    await this.#audit.record({ action: AuditAction.PASSWORD_RESET, actorId: user.id, entityType: 'User', entityId: user.id, ip });
  }

  /**
   * Sets a password chosen by someone else (admin): the user must change it at the next login.
   * Used by the admin area. Every session of the user is logged out.
   */
  async setTemporaryPassword(userId, temporaryPassword) {
    const user = await this.#users.findById(userId);
    if (!user) throw new NotFoundError('Përdoruesi nuk u gjet.');
    await this.#setPassword(user, temporaryPassword, true);
  }

  /** Logs the user out on every device (e.g. the admin deactivated the account). */
  revokeAllSessions(userId) {
    return this.#tokens.revokeAll(userId);
  }

  /** A wrong second factor counts like a wrong password (same lockout). @throws {AccountLockedError} at the fifth */
  recordFailedLogin(user, ip = null) {
    return this.#registerFailure(user, ip);
  }

  /** @returns {Promise<boolean>} */
  async verifyPassword(user, password) {
    return Boolean(user.passwordHash) && bcrypt.compare(String(password ?? ''), user.passwordHash);
  }

  /** @returns {Promise<string>} a bcrypt hash, for accounts created by the admin */
  async hashPassword(password, user) {
    this.#policy.check(password, user);
    return bcrypt.hash(password, AuthService.#BCRYPT_COST);
  }

  /** What the frontend may know about the logged-in user (never the hash or 2FA secret). */
  static publicUser({ id, firstName, lastName, email, role, staffType, mustChangePassword = false }) {
    return { id, firstName, lastName, email, role, staffType, mustChangePassword };
  }

  async #setPassword(user, password, mustChangePassword = false) {
    this.#policy.check(password, user);
    const hash = await bcrypt.hash(password, AuthService.#BCRYPT_COST);
    const updated = await this.#users.updatePassword(user.id, hash, mustChangePassword);
    await this.#tokens.revokeAll(user.id);
    await this.#resetTokens.invalidateForUser(user.id, this.#now());
    return updated;
  }

  async #registerFailure(user, ip) {
    const failures = await this.#users.incrementFailedLogins(user.id);
    await this.#audit.record({ action: AuditAction.LOGIN_FAILED, actorId: user.id, details: { failures }, ip });
    if (failures < AuthService.MAX_FAILED_LOGINS) return;

    const until = new Date(this.#now().getTime() + AuthService.LOCK_MS);
    await this.#users.lock(user.id, until);
    await this.#audit.record({ action: AuditAction.ACCOUNT_LOCKED, actorId: user.id, entityType: 'User', entityId: user.id, ip });
    throw new AccountLockedError(until);
  }
}
