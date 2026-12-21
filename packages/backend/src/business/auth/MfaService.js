import { UserRole } from '@attendly/shared';
import { readMfaToken } from '../../common/auth/token.js';
import {
  ForbiddenError,
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
  UnauthenticatedError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { AccountLockedError } from './AccountLockedError.js';

const EXPIRED = 'Koha për kodin mbaroi. Kyçuni përsëri.';
const WRONG_CODE = 'Kodi nuk është i saktë. Provoni kodin e ri nga aplikacioni.';

/**
 * Two-factor login with an authenticator app (TOTP). Required for the roles in MFA_REQUIRED_ROLES
 * (admins by default), optional for professors. Students do not use it.
 *
 * Login: AuthService checks the password and, when 2FA applies, answers with a short-lived MFA token
 * instead of a session. complete() checks the code and only then starts the session. Wrong codes count
 * as failed logins, so the same lockout (5 → 15 minutes) stops guessing. A code is accepted only once.
 */
export class MfaService {
  /** Roles that may turn 2FA on. */
  static AVAILABLE_ROLES = Object.freeze([UserRole.PROFESSOR, UserRole.ADMIN]);

  #users;
  #auth;
  #totp;
  #audit;
  #requiredRoles;
  #now;

  /**
   * @param {object} deps
   * @param {import('../../data/auth/UserRepository.js').UserRepository} deps.users
   * @param {import('./AuthService.js').AuthService} deps.auth
   * @param {import('./TotpService.js').TotpService} deps.totp
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   * @param {string[]} [deps.requiredRoles]
   * @param {() => Date} [deps.now]
   */
  constructor({ users, auth, totp, audit, requiredRoles = [UserRole.ADMIN], now = () => new Date() }) {
    this.#users = users;
    this.#auth = auth;
    this.#totp = totp;
    this.#audit = audit;
    this.#requiredRoles = requiredRoles;
    this.#now = now;
  }

  // ---------- during login (with the MFA token) ----------

  /**
   * First login of a user who must use 2FA but has not set it up: a new secret to scan.
   * @returns {Promise<{secret: string, otpauthUrl: string}>}
   */
  async beginSetup(mfaToken) {
    const claims = readMfaToken(mfaToken);
    if (!claims?.setup) throw new UnauthenticatedError(EXPIRED);
    const user = await this.#activeUser(claims.userId);
    if (user.totpEnabled) throw new InvalidStateError('2FA është aktive tashmë. Shkruani kodin nga aplikacioni.');
    return this.#newSecret(user);
  }

  /**
   * Pre: a valid MFA token and the current code. Post: a session (as after a normal login); on the
   * first setup 2FA is now on. A wrong code is a failed login (lockout after 5).
   * @throws {UnauthenticatedError} @throws {AccountLockedError} @throws {InvalidInputError} setup not started
   */
  async complete(mfaToken, code, ip = null) {
    const claims = readMfaToken(mfaToken);
    if (!claims) throw new UnauthenticatedError(EXPIRED);
    const user = await this.#activeUser(claims.userId);
    if (user.lockedUntil && user.lockedUntil > this.#now()) throw new AccountLockedError(user.lockedUntil);
    // 2FA was reset by an admin after the password step: start again, so the right screen appears.
    if (!user.totpEnabled && !claims.setup) throw new UnauthenticatedError(EXPIRED);
    if (!user.totpSecret) throw new InvalidInputError('Skanoni fillimisht kodin QR me aplikacionin.');

    const step = this.#totp.verify(code, this.#totp.open(user.totpSecret), user.totpLastStep);
    if (step === null || !(await this.#users.acceptTotpStep(user.id, step))) {
      await this.#auth.recordFailedLogin(user, ip); // throws AccountLockedError at the fifth
      throw new UnauthenticatedError(WRONG_CODE);
    }
    if (!user.totpEnabled) {
      await this.#users.enableTotp(user.id);
      await this.#audit.record({ action: AuditAction.MFA_ENABLED, actorId: user.id, entityType: 'User', entityId: user.id, ip });
    }
    return this.#auth.startSession(user, ip, `${claims.method}+totp`);
  }

  // ---------- logged in (security settings) ----------

  /** @returns {Promise<{available: boolean, required: boolean, enabled: boolean}>} */
  async status(userId) {
    const user = await this.#user(userId);
    return {
      available: MfaService.AVAILABLE_ROLES.includes(user.role),
      required: this.isRequired(user),
      enabled: user.totpEnabled,
    };
  }

  /** A new secret for a logged-in professor/admin who wants to turn 2FA on; confirmEnrollment() finishes. */
  async startEnrollment(userId) {
    const user = await this.#user(userId);
    if (!MfaService.AVAILABLE_ROLES.includes(user.role)) throw new ForbiddenError('2FA nuk ofrohet për rolin tuaj.');
    if (user.totpEnabled) throw new InvalidStateError('2FA është aktive tashmë.');
    return this.#newSecret(user);
  }

  /** Pre: startEnrollment() and the current code from the app. Post: 2FA is on. */
  async confirmEnrollment(userId, code, ip = null) {
    const user = await this.#user(userId);
    if (user.totpEnabled) throw new InvalidStateError('2FA është aktive tashmë.');
    if (!user.totpSecret) throw new InvalidInputError('Filloni aktivizimin përsëri.');
    const step = this.#totp.verify(code, this.#totp.open(user.totpSecret), user.totpLastStep);
    if (step === null || !(await this.#users.acceptTotpStep(user.id, step))) throw new InvalidInputError(WRONG_CODE);
    await this.#users.enableTotp(user.id);
    await this.#audit.record({ action: AuditAction.MFA_ENABLED, actorId: user.id, entityType: 'User', entityId: user.id, ip });
    return { enabled: true };
  }

  /** Only where 2FA is optional; needs the password AND a current code, so a stolen session cannot do it. */
  async disable(userId, password, code, ip = null) {
    const user = await this.#user(userId);
    if (this.isRequired(user)) throw new ForbiddenError('2FA është e detyrueshme për rolin tuaj.');
    if (!user.totpEnabled) throw new InvalidStateError('2FA nuk është aktive.');
    if (!(await this.#auth.verifyPassword(user, password))) throw new UnauthenticatedError('Fjalëkalimi është i gabuar.');
    const step = this.#totp.verify(code, this.#totp.open(user.totpSecret), user.totpLastStep);
    if (step === null || !(await this.#users.acceptTotpStep(user.id, step))) throw new InvalidInputError(WRONG_CODE);
    await this.#users.clearTotp(user.id);
    await this.#audit.record({ action: AuditAction.MFA_DISABLED, actorId: user.id, entityType: 'User', entityId: user.id, ip });
    return { enabled: false };
  }

  /** Admin: a user lost the phone. 2FA is off; if it is required, the next login sets it up again. */
  async reset(userId) {
    await this.#user(userId);
    await this.#users.clearTotp(userId);
  }

  /** @param {{role: string}} user */
  isRequired(user) {
    return this.#requiredRoles.includes(user.role);
  }

  // ---------- helpers ----------

  async #newSecret(user) {
    const secret = this.#totp.createSecret();
    await this.#users.setTotpSecret(user.id, this.#totp.seal(secret));
    return { secret, otpauthUrl: this.#totp.uri(user.email, secret) };
  }

  async #user(userId) {
    const user = await this.#users.findById(userId);
    if (!user) throw new NotFoundError('Përdoruesi nuk u gjet.');
    return user;
  }

  async #activeUser(userId) {
    const user = await this.#users.findById(userId);
    if (!user) throw new UnauthenticatedError(EXPIRED);
    if (!user.isActive) throw new ForbiddenError('Llogaria juaj është çaktivizuar. Kontaktoni administratën.');
    return user;
  }
}
