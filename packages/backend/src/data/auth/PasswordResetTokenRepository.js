import { Database } from '../../common/database/prisma.client.js';

/** "Forgot password" links (stored as SHA-256 hashes only). */
export class PasswordResetTokenRepository {
  create({ userId, tokenHash, expiresAt }) {
    return Database.getClient().passwordResetToken.create({ data: { userId, tokenHash, expiresAt } });
  }

  findByHash(tokenHash) {
    return Database.getClient().passwordResetToken.findUnique({ where: { tokenHash } });
  }

  /** @returns {Promise<boolean>} true if this call used the token (it can be used only once) */
  async markUsed(id, at) {
    const { count } = await Database.getClient().passwordResetToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return count === 1;
  }

  /** Older links stop working when a new one is requested or the password changes. */
  invalidateForUser(userId, at) {
    return Database.getClient().passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: at },
    });
  }
}
