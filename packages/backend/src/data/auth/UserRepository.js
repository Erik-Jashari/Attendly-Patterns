import { Database } from '../../common/database/prisma.client.js';

/** Users as login sees them: credentials, lockout counters and linked Microsoft/Google accounts. */
export class UserRepository {
  findByEmail(email) {
    return Database.getClient().user.findUnique({ where: { email } });
  }

  findById(id) {
    return Database.getClient().user.findUnique({ where: { id } });
  }

  /** @returns {Promise<number>} the number of failed logins after this one */
  async incrementFailedLogins(userId) {
    const user = await Database.getClient().user.update({
      where: { id: userId },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });
    return user.failedLoginAttempts;
  }

  /** Locks the account until `until` and starts counting failures from zero again. */
  lock(userId, until) {
    return Database.getClient().user.update({
      where: { id: userId },
      data: { lockedUntil: until, failedLoginAttempts: 0 },
    });
  }

  recordSuccessfulLogin(userId, at) {
    return Database.getClient().user.update({
      where: { id: userId },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: at },
    });
  }

  /** Also clears a lockout: whoever set a new password owns the account. */
  updatePassword(userId, passwordHash, mustChangePassword) {
    return Database.getClient().user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword, failedLoginAttempts: 0, lockedUntil: null },
    });
  }

  // ---------- 2FA (authenticator app) ----------

  /** Stores a new, not yet confirmed secret (already encrypted); 2FA stays off until enableTotp. */
  setTotpSecret(userId, sealedSecret) {
    return Database.getClient().user.update({
      where: { id: userId },
      data: { totpSecret: sealedSecret, totpEnabled: false, totpLastStep: null },
    });
  }

  enableTotp(userId) {
    return Database.getClient().user.update({ where: { id: userId }, data: { totpEnabled: true } });
  }

  /**
   * Remembers the time step of an accepted code, atomically: false if this or a later step was
   * already used (the same code twice, or two requests racing with it).
   */
  async acceptTotpStep(userId, step) {
    const { count } = await Database.getClient().user.updateMany({
      where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  }

  clearTotp(userId) {
    return Database.getClient().user.update({
      where: { id: userId },
      data: { totpSecret: null, totpEnabled: false, totpLastStep: null },
    });
  }

  // ---------- linked Microsoft / Google accounts ----------

  /** @returns {Promise<object | null>} the user linked to this external account, or null */
  async findByIdentity(provider, subject) {
    const identity = await Database.getClient().userIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
      include: { user: true },
    });
    return identity?.user ?? null;
  }

  findIdentity(userId, provider) {
    return Database.getClient().userIdentity.findUnique({ where: { userId_provider: { userId, provider } } });
  }

  linkIdentity({ userId, provider, subject, email, at }) {
    return Database.getClient().userIdentity.create({
      data: { userId, provider, subject, email, linkedAt: at, lastLoginAt: at },
    });
  }

  touchIdentity(provider, subject, at) {
    return Database.getClient().userIdentity.update({
      where: { provider_subject: { provider, subject } },
      data: { lastLoginAt: at },
    });
  }
}
