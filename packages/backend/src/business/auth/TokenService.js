import { randomUUID } from 'node:crypto';
import { createToken } from '../../common/auth/token.js';
import { UnauthenticatedError } from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { randomToken, sha256 } from './secure-random.js';

/**
 * The tokens of a logged-in browser:
 *  - access token: a JWT valid for 15 minutes, sent with every API request;
 *  - refresh token: random, valid for 14 days, kept in an httpOnly cookie (JavaScript cannot read it),
 *    stored in the database only as a hash.
 *
 * Rotation: every refresh replaces the refresh token with a new one of the same "family".
 * If an already replaced token is used again, someone has a stolen copy: the whole family
 * is revoked and both the thief and the user have to log in again.
 */
export class TokenService {
  static REFRESH_TTL_MS = 14 * 24 * 60 * 60 * 1000;
  /** Two tabs refreshing at the same moment is not theft: the second one just retries. */
  static #CONCURRENT_REFRESH_MS = 10_000;

  #repository;
  #audit;
  #now;

  /**
   * @param {import('../../data/auth/RefreshTokenRepository.js').RefreshTokenRepository} repository
   * @param {import('../audit/AuditService.js').AuditService} audit
   * @param {() => Date} [now]
   */
  constructor(repository, audit, now = () => new Date()) {
    this.#repository = repository;
    this.#audit = audit;
    this.#now = now;
  }

  /** A new login: new access token and a new refresh-token family. */
  async issue(user) {
    const refresh = await this.#createRefreshToken(user.id, randomUUID());
    return { accessToken: createToken(user), refreshToken: refresh.raw, refreshExpiresAt: refresh.expiresAt };
  }

  /**
   * @param {string} rawToken the refresh token from the cookie
   * @returns {Promise<{user: object, accessToken: string, refreshToken: string, refreshExpiresAt: Date}>}
   * @throws {UnauthenticatedError} unknown, expired, revoked or stolen token, or deactivated user
   */
  async rotate(rawToken, ip = null) {
    const now = this.#now();
    const row = rawToken ? await this.#repository.findByHash(sha256(rawToken)) : null;
    if (!row) throw new UnauthenticatedError();

    if (row.revokedAt) {
      const justReplaced = row.replacedById && now - row.revokedAt < TokenService.#CONCURRENT_REFRESH_MS;
      if (!justReplaced) {
        await this.#repository.revokeFamily(row.familyId, now);
        await this.#audit.record({
          action: AuditAction.REFRESH_TOKEN_REUSED,
          actorId: row.userId,
          entityType: 'User',
          entityId: row.userId,
          ip,
        });
      }
      throw new UnauthenticatedError();
    }
    if (row.expiresAt <= now) throw new UnauthenticatedError();
    if (!row.user.isActive) {
      await this.#repository.revokeAllForUser(row.userId, now);
      throw new UnauthenticatedError('Llogaria juaj është çaktivizuar.');
    }

    const next = await this.#createRefreshToken(row.userId, row.familyId);
    if (!(await this.#repository.revokeIfActive(row.id, now, next.id))) {
      // Another request used the same token a moment earlier: keep that one, drop ours.
      await this.#repository.revokeIfActive(next.id, now);
      throw new UnauthenticatedError();
    }
    return {
      user: row.user,
      accessToken: createToken(row.user),
      refreshToken: next.raw,
      refreshExpiresAt: next.expiresAt,
    };
  }

  /** Logout: this browser's token family stops working. Unknown tokens are ignored. */
  async revoke(rawToken) {
    if (!rawToken) return null;
    const row = await this.#repository.findByHash(sha256(rawToken));
    if (!row) return null;
    await this.#repository.revokeFamily(row.familyId, this.#now());
    return row.userId;
  }

  /** Logs the user out everywhere (password changed, account deactivated). */
  revokeAll(userId) {
    return this.#repository.revokeAllForUser(userId, this.#now());
  }

  async #createRefreshToken(userId, familyId) {
    const raw = randomToken();
    const expiresAt = new Date(this.#now().getTime() + TokenService.REFRESH_TTL_MS);
    const row = await this.#repository.create({ userId, tokenHash: sha256(raw), familyId, expiresAt });
    return { id: row.id, raw, expiresAt };
  }
}
