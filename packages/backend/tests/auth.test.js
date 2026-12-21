import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { AccountLockedError } from '../src/business/auth/AccountLockedError.js';
import { AuthService } from '../src/business/auth/AuthService.js';
import { ExternalLoginService } from '../src/business/auth/ExternalLoginService.js';
import { TokenService } from '../src/business/auth/TokenService.js';
import { sha256 } from '../src/business/auth/secure-random.js';
import { AuthGuard } from '../src/common/auth/auth-guard.js';
import { createToken } from '../src/common/auth/token.js';
import {
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  UnauthenticatedError,
} from '../src/common/errors/domain-errors.js';

const PASSWORD = 'correct horse 42';
const passwordHash = await bcrypt.hash(PASSWORD, 4);

// ---------- in-memory fakes of the data layer ----------

function fakeUsers(initial) {
  const users = new Map(initial.map((u) => [u.id, { failedLoginAttempts: 0, lockedUntil: null, ...u }]));
  const identities = [];
  return {
    users,
    identities,
    findByEmail: async (email) => [...users.values()].find((u) => u.email === email) ?? null,
    findById: async (id) => users.get(id) ?? null,
    incrementFailedLogins: async (id) => ++users.get(id).failedLoginAttempts,
    lock: async (id, until) => Object.assign(users.get(id), { lockedUntil: until, failedLoginAttempts: 0 }),
    recordSuccessfulLogin: async (id, at) =>
      Object.assign(users.get(id), { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: at }),
    updatePassword: async (id, hash, mustChangePassword) =>
      Object.assign(users.get(id), { passwordHash: hash, mustChangePassword, lockedUntil: null }),
    findByIdentity: async (provider, subject) => {
      const identity = identities.find((i) => i.provider === provider && i.subject === subject);
      return identity ? users.get(identity.userId) : null;
    },
    findIdentity: async (userId, provider) =>
      identities.find((i) => i.userId === userId && i.provider === provider) ?? null,
    linkIdentity: async (identity) => identities.push(identity),
    touchIdentity: async () => {},
  };
}

function fakeRefreshTokens(users) {
  const rows = [];
  return {
    rows,
    create: async (data) => {
      const row = { id: `rt${rows.length + 1}`, revokedAt: null, replacedById: null, userId: data.userId, ...data };
      rows.push(row);
      return row;
    },
    findByHash: async (hash) => {
      const row = rows.find((r) => r.tokenHash === hash);
      return row ? { ...row, user: users.users.get(row.userId) } : null;
    },
    revokeIfActive: async (id, at, replacedById = null) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.revokedAt) return false;
      Object.assign(row, { revokedAt: at, replacedById });
      return true;
    },
    revokeFamily: async (familyId, at) => rows.filter((r) => r.familyId === familyId && !r.revokedAt).forEach((r) => (r.revokedAt = at)),
    revokeAllForUser: async (userId, at) => rows.filter((r) => r.userId === userId && !r.revokedAt).forEach((r) => (r.revokedAt = at)),
  };
}

function fakeResetTokens() {
  const rows = [];
  return {
    rows,
    create: async (data) => rows.push({ id: `pr${rows.length + 1}`, usedAt: null, ...data }),
    findByHash: async (hash) => rows.find((r) => r.tokenHash === hash) ?? null,
    markUsed: async (id, at) => {
      const row = rows.find((r) => r.id === id);
      if (row.usedAt) return false;
      row.usedAt = at;
      return true;
    },
    invalidateForUser: async (userId, at) => rows.filter((r) => r.userId === userId && !r.usedAt).forEach((r) => (r.usedAt = at)),
  };
}

/** A provider that "proves" whatever identity the test puts in `next`. */
function fakeProvider({ name = 'google', allowedOrganizations = [] } = {}) {
  return {
    name,
    label: name,
    identityType: name.toUpperCase(),
    allowedOrganizations,
    next: null,
    authorizationUrl: ({ state }) => `https://idp.test/authorize?state=${state}`,
    async identify() {
      return this.next;
    },
  };
}

// ---------- setup ----------

let clock;
let users;
let refreshTokens;
let resetTokens;
let audit;
let emails;
let auth;

const now = () => clock;
const advance = (ms) => (clock = new Date(clock.getTime() + ms));

beforeEach(() => {
  clock = new Date('2026-12-19T10:00:00Z');
  users = fakeUsers([
    { id: 'u1', firstName: 'Ana', lastName: 'Test', role: 'STUDENT', email: 'ana@ubt-uni.net', passwordHash, isActive: true },
    { id: 'u2', firstName: 'Bes', lastName: 'Off', role: 'STUDENT', email: 'bes@ubt-uni.net', passwordHash, isActive: false },
    { id: 'u3', firstName: 'Sso', lastName: 'Only', role: 'STUDENT', email: 'sso@ubt-uni.net', passwordHash: null, isActive: true },
  ]);
  refreshTokens = fakeRefreshTokens(users);
  resetTokens = fakeResetTokens();
  audit = { entries: [], record: async (entry) => audit.entries.push(entry) };
  emails = [];
  auth = new AuthService({
    users,
    tokens: new TokenService(refreshTokens, audit, now),
    resetTokens,
    audit,
    emailSender: { send: async (message) => emails.push(message) },
    publicUrl: 'http://app.test',
    now,
  });
});

const request = (token) => ({ get: () => (token ? `Bearer ${token}` : undefined) });
const guard = (middleware, req) => middleware(req, {}, () => {});

// ---------- password login ----------

describe('password login', () => {
  test('wrong email or password: the same 401 error', async () => {
    await assert.rejects(auth.login('nobody@ubt-uni.net', PASSWORD), UnauthenticatedError);
    await assert.rejects(auth.login('ana@ubt-uni.net', 'wrong'), UnauthenticatedError);
  });

  test('success: a token the guard accepts, a refresh token, and no password hash', async () => {
    const session = await auth.login(' ANA@ubt-uni.net ', PASSWORD);
    assert.equal(session.user.passwordHash, undefined);
    assert.ok(session.refreshToken);

    const req = request(session.accessToken);
    guard(AuthGuard.requireRole('STUDENT'), req);
    assert.deepEqual(AuthGuard.currentUser(req), { id: 'u1', role: 'STUDENT' });
    assert.throws(() => guard(AuthGuard.requireRole('PROFESSOR'), req), { status: 403 });
  });

  test('the fifth wrong password locks the account, even for the right password', async () => {
    for (let i = 0; i < 4; i++) await assert.rejects(auth.login('ana@ubt-uni.net', 'wrong'), UnauthenticatedError);
    await assert.rejects(auth.login('ana@ubt-uni.net', 'wrong'), AccountLockedError);
    await assert.rejects(auth.login('ana@ubt-uni.net', PASSWORD), AccountLockedError);

    advance(AuthService.LOCK_MS + 1000);
    assert.ok(await auth.login('ana@ubt-uni.net', PASSWORD));
  });

  test('a deactivated account cannot log in (but only learns it with the right password)', async () => {
    await assert.rejects(auth.login('bes@ubt-uni.net', 'wrong'), UnauthenticatedError);
    await assert.rejects(auth.login('bes@ubt-uni.net', PASSWORD), ForbiddenError);
  });

  test('an account without a password (external login only) cannot use password login', async () => {
    await assert.rejects(auth.login('sso@ubt-uni.net', ''), UnauthenticatedError);
  });
});

// ---------- refresh tokens ----------

describe('refresh tokens', () => {
  test('rotation: each refresh gives a new working token', async () => {
    const first = await auth.login('ana@ubt-uni.net', PASSWORD);
    const second = await auth.refresh(first.refreshToken);
    assert.notEqual(second.refreshToken, first.refreshToken);
    assert.ok(await auth.refresh(second.refreshToken));
  });

  test('reusing a replaced token revokes the whole family (stolen token)', async () => {
    const first = await auth.login('ana@ubt-uni.net', PASSWORD);
    const second = await auth.refresh(first.refreshToken);
    advance(60_000);

    await assert.rejects(auth.refresh(first.refreshToken), UnauthenticatedError);
    await assert.rejects(auth.refresh(second.refreshToken), UnauthenticatedError);
    assert.ok(audit.entries.some((e) => e.action === 'auth.refresh_token_reused'));
  });

  test('two tabs refreshing at the same moment is not treated as theft', async () => {
    const first = await auth.login('ana@ubt-uni.net', PASSWORD);
    const second = await auth.refresh(first.refreshToken);
    await assert.rejects(auth.refresh(first.refreshToken), UnauthenticatedError);
    assert.ok(await auth.refresh(second.refreshToken));
  });

  test('logout and deactivation stop the refresh token', async () => {
    const a = await auth.login('ana@ubt-uni.net', PASSWORD);
    await auth.logout(a.refreshToken);
    await assert.rejects(auth.refresh(a.refreshToken), UnauthenticatedError);

    const b = await auth.login('ana@ubt-uni.net', PASSWORD);
    users.users.get('u1').isActive = false;
    await assert.rejects(auth.refresh(b.refreshToken), UnauthenticatedError);
  });

  test('an expired refresh token does not work', async () => {
    const session = await auth.login('ana@ubt-uni.net', PASSWORD);
    advance(TokenService.REFRESH_TTL_MS + 1000);
    await assert.rejects(auth.refresh(session.refreshToken), UnauthenticatedError);
  });
});

// ---------- passwords ----------

describe('passwords', () => {
  test('change password: checks the current one and the policy, logs other devices out', async () => {
    const other = await auth.login('ana@ubt-uni.net', PASSWORD);
    await assert.rejects(auth.changePassword('u1', 'wrong', 'a brand new secret'), UnauthenticatedError);
    await assert.rejects(auth.changePassword('u1', PASSWORD, 'short'), InvalidInputError);

    const session = await auth.changePassword('u1', PASSWORD, 'a brand new secret');
    assert.equal(session.user.mustChangePassword, false);
    await assert.rejects(auth.refresh(other.refreshToken), UnauthenticatedError);
    assert.ok(await auth.login('ana@ubt-uni.net', 'a brand new secret'));
  });

  test('a temporary password (admin) must be changed: only change-password accepts the token', async () => {
    await auth.setTemporaryPassword('u1', 'temporary pass 1');
    const session = await auth.login('ana@ubt-uni.net', 'temporary pass 1');
    assert.equal(session.user.mustChangePassword, true);

    const req = request(session.accessToken);
    assert.throws(() => guard(AuthGuard.requireRole('STUDENT'), req), { status: 403, reason: 'PASSWORD_CHANGE_REQUIRED' });
    guard(AuthGuard.requireLogin(), req); // the change-password route still works
  });

  test('reset: unknown emails get no email; the link works once and only before it expires', async () => {
    await auth.requestPasswordReset('nobody@ubt-uni.net');
    assert.equal(emails.length, 0);

    await auth.requestPasswordReset('ana@ubt-uni.net');
    const token = emails[0].text.match(/reset_token=([\w-]+)/)[1];
    assert.equal(resetTokens.rows[0].tokenHash, sha256(token)); // only the hash is stored

    await auth.resetPassword(token, 'reset new password');
    await assert.rejects(auth.resetPassword(token, 'another new password'), InvalidInputError);
    assert.ok(await auth.login('ana@ubt-uni.net', 'reset new password'));

    await auth.requestPasswordReset('ana@ubt-uni.net');
    const late = emails[1].text.match(/reset_token=([\w-]+)/)[1];
    advance(AuthService.RESET_LINK_TTL_MS + 1000);
    await assert.rejects(auth.resetPassword(late, 'too late password'), InvalidInputError);
  });
});

// ---------- external login ----------

describe('external login (Microsoft / Google)', () => {
  const identity = (overrides) => ({
    provider: 'GOOGLE',
    subject: 'google-123',
    email: 'sso@ubt-uni.net',
    emailVerified: true,
    organization: 'ubt-uni.net',
    ...overrides,
  });

  /** Runs start → finish → redeem like the browser would. */
  async function loginWith(service, provider, who, { browserState } = {}) {
    provider.next = who;
    const { state } = service.start(provider.name, 'http://app.test/api/auth/google/callback');
    const code = await service.finish(provider.name, { code: 'c', state, browserState: browserState ?? state });
    return service.redeem(code);
  }

  test('only configured providers exist', () => {
    const service = new ExternalLoginService({ auth, users, audit, providers: [] });
    assert.deepEqual(service.listProviders(), []);
    assert.throws(() => service.start('google', 'x'), NotFoundError);
  });

  test('first login links by verified email, later logins find the user by the provider id', async () => {
    const provider = fakeProvider();
    const service = new ExternalLoginService({ auth, users, audit, providers: [provider], now });

    const session = await loginWith(service, provider, identity());
    assert.equal(session.user.id, 'u3');
    assert.equal(users.identities.length, 1);

    // The email at the provider changed: still the same user, found by subject.
    const again = await loginWith(service, provider, identity({ email: 'changed@gmail.com' }));
    assert.equal(again.user.id, 'u3');
  });

  test('the answer must come back to the browser that started the login', async () => {
    const provider = fakeProvider();
    const service = new ExternalLoginService({ auth, users, audit, providers: [provider], now });
    await assert.rejects(loginWith(service, provider, identity(), { browserState: 'other' }), UnauthenticatedError);
  });

  test('never creates accounts, never trusts unverified emails', async () => {
    const provider = fakeProvider();
    const service = new ExternalLoginService({ auth, users, audit, providers: [provider], now });
    await assert.rejects(loginWith(service, provider, identity({ email: 'stranger@ubt-uni.net' })), NotFoundError);
    await assert.rejects(loginWith(service, provider, identity({ emailVerified: false })), ForbiddenError);
  });

  test('allowed organizations: others are rejected, emails of allowed ones are trusted', async () => {
    const provider = fakeProvider({ name: 'microsoft', allowedOrganizations: ['ubt-tenant'] });
    const service = new ExternalLoginService({ auth, users, audit, providers: [provider], now });
    const ms = (overrides) => identity({ provider: 'MICROSOFT', subject: 'ms-1', emailVerified: false, ...overrides });

    await assert.rejects(loginWith(service, provider, ms({ organization: 'evil-tenant' })), ForbiddenError);
    const session = await loginWith(service, provider, ms({ organization: 'ubt-tenant' }));
    assert.equal(session.user.id, 'u3');
  });

  test('a second account of the same provider cannot take over an already linked user', async () => {
    const provider = fakeProvider();
    const service = new ExternalLoginService({ auth, users, audit, providers: [provider], now });
    await loginWith(service, provider, identity());
    await assert.rejects(loginWith(service, provider, identity({ subject: 'google-999' })), ForbiddenError);
  });

  test('deactivated users are rejected; login codes work once', async () => {
    const provider = fakeProvider();
    const service = new ExternalLoginService({ auth, users, audit, providers: [provider], now });
    await assert.rejects(loginWith(service, provider, identity({ email: 'bes@ubt-uni.net' })), ForbiddenError);

    provider.next = identity();
    const { state } = service.start('google', 'cb');
    const code = await service.finish('google', { code: 'c', state, browserState: state });
    assert.ok(await service.redeem(code));
    await assert.rejects(service.redeem(code), UnauthenticatedError);
  });
});

// ---------- guard ----------

test('guard: a missing, invalid or foreign token gives 401', () => {
  assert.throws(() => guard(AuthGuard.requireRole('STUDENT'), request(undefined)), { status: 401 });
  assert.throws(() => guard(AuthGuard.requireRole('STUDENT'), request('not-a-token')), { status: 401 });
  const multi = AuthGuard.requireRole('PROFESSOR', 'ADMIN');
  guard(multi, request(createToken({ id: 'a', role: 'ADMIN' })));
});
