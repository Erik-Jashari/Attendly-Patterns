/* global fetch */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import { generateSync } from 'otplib';
import { AccountLockedError } from '../src/business/auth/AccountLockedError.js';
import { AuthService } from '../src/business/auth/AuthService.js';
import { MfaService } from '../src/business/auth/MfaService.js';
import { TotpService } from '../src/business/auth/TotpService.js';
import { createMfaToken, createToken, readMfaToken, readToken } from '../src/common/auth/token.js';
import {
  ForbiddenError,
  InvalidInputError,
  InvalidStateError,
  UnauthenticatedError,
} from '../src/common/errors/domain-errors.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { AuthController } from '../src/presentation/auth/AuthController.js';
import { AuthRoutes } from '../src/presentation/auth/AuthRoutes.js';

const PASSWORD = 'correct horse 42';
const passwordHash = await bcrypt.hash(PASSWORD, 4);
const KEY = 'a test key that is long enough';

let clock;
const now = () => clock;
const advance = (ms) => (clock = new Date(clock.getTime() + ms));
/** The code an authenticator app shows right now (or `offsetSteps` codes later). */
const codeFor = (secret, offsetSteps = 0) =>
  generateSync({ secret, period: 30, epoch: Math.floor(clock.getTime() / 1000) + offsetSteps * 30 });

function fakeUsers(initial) {
  const users = new Map(
    initial.map((u) => [
      u.id,
      { failedLoginAttempts: 0, lockedUntil: null, isActive: true, passwordHash, totpSecret: null, totpEnabled: false, totpLastStep: null, ...u },
    ]),
  );
  return {
    users,
    findByEmail: async (email) => [...users.values()].find((u) => u.email === email) ?? null,
    findById: async (id) => (users.has(id) ? { ...users.get(id) } : null),
    incrementFailedLogins: async (id) => ++users.get(id).failedLoginAttempts,
    lock: async (id, until) => Object.assign(users.get(id), { lockedUntil: until, failedLoginAttempts: 0 }),
    recordSuccessfulLogin: async (id) => Object.assign(users.get(id), { failedLoginAttempts: 0, lockedUntil: null }),
    setTotpSecret: async (id, sealed) => Object.assign(users.get(id), { totpSecret: sealed, totpEnabled: false, totpLastStep: null }),
    enableTotp: async (id) => Object.assign(users.get(id), { totpEnabled: true }),
    acceptTotpStep: async (id, step) => {
      const user = users.get(id);
      if (user.totpLastStep !== null && user.totpLastStep >= step) return false;
      user.totpLastStep = step;
      return true;
    },
    clearTotp: async (id) => Object.assign(users.get(id), { totpSecret: null, totpEnabled: false, totpLastStep: null }),
  };
}

let users;
let audit;
let auth;
let totp;
let mfa;
let sessions;

beforeEach(() => {
  clock = new Date('2026-12-20T10:00:00Z');
  users = fakeUsers([
    { id: 'a1', firstName: 'Ada', lastName: 'Admin', role: 'ADMIN', email: 'admin@ubt-uni.net' },
    { id: 'p1', firstName: 'Pro', lastName: 'Fesor', role: 'PROFESSOR', email: 'prof@ubt-uni.net' },
    { id: 's1', firstName: 'Stu', lastName: 'Dent', role: 'STUDENT', email: 'stu@ubt-uni.net' },
  ]);
  audit = { entries: [], record: async (entry) => audit.entries.push(entry) };
  sessions = [];
  const tokens = {
    issue: async (user) => {
      sessions.push(user.id);
      return { accessToken: `access-${user.id}`, refreshToken: `refresh-${user.id}`, refreshExpiresAt: new Date(clock.getTime() + 3600e3) };
    },
    revokeAll: async () => {},
  };
  auth = new AuthService({
    users,
    tokens,
    resetTokens: {},
    audit,
    emailSender: { send: async () => {} },
    publicUrl: 'http://app.test',
    mfaRequiredRoles: ['ADMIN'],
    now,
  });
  totp = new TotpService(KEY, now);
  mfa = new MfaService({ users, auth, totp, audit, requiredRoles: ['ADMIN'], now });
});

/** Admin: password step, setup, first code → 2FA on and a session. Returns the plain secret. */
async function setUpAdmin() {
  const challenge = await auth.login('admin@ubt-uni.net', PASSWORD);
  const { secret } = await mfa.beginSetup(challenge.mfaToken);
  await mfa.complete(challenge.mfaToken, codeFor(secret));
  return secret;
}

// ---------- TotpService ----------

test('totp: the current code and one step of drift are accepted, others are not', () => {
  const secret = totp.createSecret();
  assert.ok(totp.verify(codeFor(secret), secret));
  assert.ok(totp.verify(codeFor(secret, -1), secret));
  assert.ok(totp.verify(codeFor(secret, 1), secret));
  assert.equal(totp.verify(codeFor(secret, 3), secret), null);
  assert.equal(totp.verify('12345', secret), null);
  assert.equal(totp.verify('abcdef', secret), null);
  assert.equal(totp.verify(codeFor(secret), null), null);
});

test('totp: a code at or before the last accepted step is refused (no replay)', () => {
  const secret = totp.createSecret();
  const step = totp.verify(codeFor(secret), secret);
  assert.equal(totp.verify(codeFor(secret), secret, step), null);
  advance(30_000);
  assert.equal(totp.verify(codeFor(secret), secret, step), step + 1);
});

test('totp: secrets are sealed (not readable) and only the same key opens them', () => {
  const secret = totp.createSecret();
  const sealed = totp.seal(secret);
  assert.ok(!sealed.includes(secret));
  assert.notEqual(totp.seal(secret), sealed); // a new IV every time
  assert.equal(totp.open(sealed), secret);
  assert.equal(new TotpService('another key that is long enough').open(sealed), null);
  assert.equal(totp.open('v1.broken'), null);
  assert.throws(() => new TotpService(''));
  assert.match(totp.uri('admin@ubt-uni.net', secret), /^otpauth:\/\/totp\/.*secret=/);
});

// ---------- tokens ----------

test('tokens: an MFA token is not an access token and the other way round', () => {
  const mfaToken = createMfaToken({ userId: 'a1', method: 'password', setup: true });
  assert.equal(readToken(mfaToken), null);
  assert.deepEqual(readMfaToken(mfaToken), { userId: 'a1', method: 'password', setup: true });
  assert.equal(readMfaToken(createToken({ id: 'a1', role: 'ADMIN' })), null);
  assert.equal(readMfaToken('garbage'), null);
});

// ---------- login with 2FA ----------

test('login: no 2FA for students and professors without it; an admin always gets the 2FA step', async () => {
  assert.equal((await auth.login('stu@ubt-uni.net', PASSWORD)).accessToken, 'access-s1');
  assert.equal((await auth.login('prof@ubt-uni.net', PASSWORD)).accessToken, 'access-p1');
  const challenge = await auth.login('admin@ubt-uni.net', PASSWORD);
  assert.equal(challenge.mfaRequired, true);
  assert.equal(challenge.setup, true);
  assert.equal(challenge.accessToken, undefined);
  assert.deepEqual(sessions, ['s1', 'p1']);
});

test('first admin login: scan, confirm the code → 2FA on, session started, audited', async () => {
  const secret = await setUpAdmin();
  assert.ok(secret);
  assert.equal(users.users.get('a1').totpEnabled, true);
  assert.notEqual(users.users.get('a1').totpSecret, secret, 'stored encrypted');
  assert.deepEqual(sessions, ['a1']);
  assert.ok(audit.entries.some((e) => e.action === 'auth.mfa_enabled'));
  assert.ok(audit.entries.some((e) => e.action === 'auth.login' && e.details.method === 'password+totp'));

  // Next login: a code, no setup.
  advance(60_000);
  const challenge = await auth.login('admin@ubt-uni.net', PASSWORD);
  assert.equal(challenge.setup, false);
  await assert.rejects(mfa.beginSetup(challenge.mfaToken), UnauthenticatedError);
  const session = await mfa.complete(challenge.mfaToken, codeFor(secret));
  assert.equal(session.accessToken, 'access-a1');
});

test('2FA step: the same code twice is refused; a wrong code counts as a failed login → lockout', async () => {
  const secret = await setUpAdmin();
  const challenge = await auth.login('admin@ubt-uni.net', PASSWORD);
  await assert.rejects(mfa.complete(challenge.mfaToken, codeFor(secret)), UnauthenticatedError, 'already used');

  // The replay above was failure 1; failures 2-4 are refused, the fifth locks the account.
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(mfa.complete(challenge.mfaToken, '000000'), UnauthenticatedError);
  }
  await assert.rejects(mfa.complete(challenge.mfaToken, '000000'), AccountLockedError);
  advance(30_000);
  await assert.rejects(mfa.complete(challenge.mfaToken, codeFor(secret)), AccountLockedError, 'even the right code');
});

test('2FA step: an expired or foreign token, or a deactivated account, is refused', async () => {
  await assert.rejects(mfa.complete('garbage', '123456'), UnauthenticatedError);
  await assert.rejects(mfa.complete(createToken({ id: 'a1', role: 'ADMIN' }), '123456'), UnauthenticatedError);
  const challenge = await auth.login('admin@ubt-uni.net', PASSWORD);
  await assert.rejects(mfa.complete(challenge.mfaToken, '123456'), InvalidInputError, 'QR not scanned yet');
  users.users.get('a1').isActive = false;
  await assert.rejects(mfa.beginSetup(challenge.mfaToken), ForbiddenError);
});

test('2FA step: if an admin reset 2FA after the password step, the old (code) token no longer works', async () => {
  const secret = await setUpAdmin();
  advance(30_000);
  const challenge = await auth.login('admin@ubt-uni.net', PASSWORD);
  await mfa.reset('a1');
  await assert.rejects(mfa.complete(challenge.mfaToken, codeFor(secret)), UnauthenticatedError);
});

// ---------- security settings ----------

test('professor: turn 2FA on from the settings, then every login asks for the code', async () => {
  assert.deepEqual(await mfa.status('p1'), { available: true, required: false, enabled: false });
  const { secret, otpauthUrl } = await mfa.startEnrollment('p1');
  assert.match(otpauthUrl, /prof%40ubt-uni\.net|prof@ubt-uni\.net/);
  await assert.rejects(mfa.confirmEnrollment('p1', '000000'), InvalidInputError);
  assert.deepEqual(await mfa.confirmEnrollment('p1', codeFor(secret)), { enabled: true });
  await assert.rejects(mfa.startEnrollment('p1'), InvalidStateError);

  advance(30_000);
  const challenge = await auth.login('prof@ubt-uni.net', PASSWORD);
  assert.equal(challenge.mfaRequired, true);
  assert.equal(challenge.setup, false);
});

test('students cannot enroll; admins cannot turn a required 2FA off', async () => {
  assert.deepEqual(await mfa.status('s1'), { available: false, required: false, enabled: false });
  await assert.rejects(mfa.startEnrollment('s1'), ForbiddenError);
  const secret = await setUpAdmin();
  advance(30_000);
  await assert.rejects(mfa.disable('a1', PASSWORD, codeFor(secret)), ForbiddenError);
});

test('professor: turning 2FA off needs the password and a current code', async () => {
  const { secret } = await mfa.startEnrollment('p1');
  await mfa.confirmEnrollment('p1', codeFor(secret));
  advance(30_000);
  await assert.rejects(mfa.disable('p1', 'wrong password', codeFor(secret)), UnauthenticatedError);
  await assert.rejects(mfa.disable('p1', PASSWORD, '000000'), InvalidInputError);
  assert.deepEqual(await mfa.disable('p1', PASSWORD, codeFor(secret)), { enabled: false });
  assert.equal(users.users.get('p1').totpSecret, null);
  assert.ok(audit.entries.some((e) => e.action === 'auth.mfa_disabled'));
  assert.equal((await auth.login('prof@ubt-uni.net', PASSWORD)).accessToken, 'access-p1');
});

test('admin reset: 2FA off; a required role sets it up again at the next login', async () => {
  await setUpAdmin();
  await mfa.reset('a1');
  assert.equal(users.users.get('a1').totpEnabled, false);
  const challenge = await auth.login('admin@ubt-uni.net', PASSWORD);
  assert.equal(challenge.setup, true);
});

// ---------- HTTP ----------

async function withServer(fn) {
  const app = express();
  app.use(express.json());
  const external = { listProviders: () => [] };
  app.use('/api/auth', AuthRoutes.create(new AuthController(auth, external, mfa)));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;
  const post = (path, body, token) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  try {
    await fn({ base, post });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('http: the password step returns the challenge without a cookie; the code step sets it', async () => {
  await withServer(async ({ post }) => {
    const login = await post('/login', { email: 'admin@ubt-uni.net', password: PASSWORD });
    assert.equal(login.status, 200);
    assert.equal(login.headers.get('set-cookie'), null);
    const challenge = await login.json();
    assert.deepEqual(Object.keys(challenge).sort(), ['mfaRequired', 'mfaToken', 'setup']);

    const setup = await (await post('/mfa/setup', { mfaToken: challenge.mfaToken })).json();
    assert.ok(setup.secret && setup.otpauthUrl);

    const bad = await post('/mfa', { mfaToken: challenge.mfaToken, code: '12' });
    assert.equal(bad.status, 400);

    const done = await post('/mfa', { mfaToken: challenge.mfaToken, code: codeFor(setup.secret) });
    assert.equal(done.status, 200);
    assert.match(done.headers.get('set-cookie'), /attendly_refresh=refresh-a1/);
    assert.equal((await done.json()).token, 'access-a1');
  });
});

test('http: status / enroll need a login; disable checks the body', async () => {
  await withServer(async ({ base, post }) => {
    assert.equal((await fetch(`${base}/mfa`)).status, 401);
    const token = createToken({ id: 'p1', role: 'PROFESSOR' });
    const status = await fetch(`${base}/mfa`, { headers: { Authorization: `Bearer ${token}` } });
    assert.deepEqual(await status.json(), { available: true, required: false, enabled: false });
    const enroll = await (await post('/mfa/enroll', {}, token)).json();
    const confirm = await post('/mfa/enroll/confirm', { code: codeFor(enroll.secret) }, token);
    assert.deepEqual(await confirm.json(), { enabled: true });
    assert.equal((await post('/mfa/disable', { code: '123456' }, token)).status, 400);
  });
});
