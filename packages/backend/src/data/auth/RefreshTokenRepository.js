import { Database } from '../../common/database/prisma.client.js';

/** Refresh tokens (stored as SHA-256 hashes only). */
export class RefreshTokenRepository {
  create({ userId, tokenHash, familyId, expiresAt }) {
    return Database.getClient().refreshToken.create({ data: { userId, tokenHash, familyId, expiresAt } });
  }

  /** The token with its user, or null. */
  findByHash(tokenHash) {
    return Database.getClient().refreshToken.findUnique({ where: { tokenHash }, include: { user: true } });
  }

  /**
   * Marks a token as used up, only if it was still active. Two requests with the same token
   * cannot both succeed: the second one changes nothing.
   * @returns {Promise<boolean>} true if this call revoked it
   */
  async revokeIfActive(id, at, replacedById = null) {
    const { count } = await Database.getClient().refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: at, replacedById },
    });
    return count === 1;
  }

  revokeFamily(familyId, at) {
    return Database.getClient().refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: at },
    });
  }

  revokeAllForUser(userId, at) {
    return Database.getClient().refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: at },
    });
  }
}
