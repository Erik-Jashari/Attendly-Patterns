/* global fetch, URL */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { passkeyPayload } from '@attendly/shared';
import express from 'express';
import { PasskeyService } from '../src/business/attendance/PasskeyService.js';
import { ScanChallengeStore } from '../src/business/attendance/ScanChallengeStore.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { AttendanceController } from '../src/presentation/attendance/AttendanceController.js';
import { AttendanceRoutes } from '../src/presentation/attendance/AttendanceRoutes.js';
import { PasskeyController } from '../src/presentation/attendance/PasskeyController.js';

const ORIGIN = 'https://attendly.example';
const sha256 = (data) => createHash('sha256').update(data).digest();
const b64 = (data) => Buffer.from(data).toString('base64url');

/** Just enough CBOR for a WebAuthn answer: small integers, text, bytes and maps. */
function cbor(value) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    return n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  };
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  return Buffer.concat([head(5, value.size), ...[...value].flat().map(cbor)]);
}

/** A phone's passkey chip: answers like a browser. `unlocked: false` = tapped, but no face, finger or PIN. */
class Authenticator {
  id = randomBytes(16);
  #keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  #counter = 0;

  #client(type, options, origin) {
    return Buffer.from(JSON.stringify({ type, challenge: options.challenge, origin, crossOrigin: false }));
  }

  #authData(rpId, unlocked, attested = Buffer.alloc(0)) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.#counter++);
    const flags = 0x01 | (unlocked ? 0x04 : 0) | (attested.length ? 0x40 : 0);
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), counter, attested]);
  }

  register(options, { origin = ORIGIN, unlocked = true } = {}) {
    const { x, y } = this.#keys.publicKey.export({ format: 'jwk' });
    const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')]]));
    const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, cose]);
    const authData = this.#authData(options.rp.id, unlocked, attested);
    return this.#answer({
      clientDataJSON: b64(this.#client('webauthn.create', options, origin)),
      attestationObject: b64(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))),
      transports: ['internal'],
    });
  }

  confirm(options, { origin = ORIGIN, unlocked = true } = {}) {
    const client = this.#client('webauthn.get', options, origin);
    const authData = this.#authData(options.rpId, unlocked);
    return this.#answer({
      clientDataJSON: b64(client),
      authenticatorData: b64(authData),
      signature: b64(sign('sha256', Buffer.concat([authData, sha256(client)]), this.#keys.privateKey)),
    });
  }

  #answer(response) {
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response };
  }
}

/** The scan key of one browser (scan-key.js). */
function scanKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return {
    fingerprint: createHash('sha256').update(spki).digest('hex'),
    /** The body of a registration, signed by this browser. */
    proof: (response) => ({
      response,
      publicKey: b64(spki),
      signature: b64(sign('sha256', Buffer.from(passkeyPayload(response)), { key: privateKey, dsaEncoding: 'ieee-p1363' })),
    }),
  };
}

class FakeRepository {
  needed = true;
  devices = [];
  passkeys = [];
  async hasOpenSessionWithUserVerification() { return this.needed; }
  async findStudent(id) { return { id, isActive: true, email: `${id}@example.com` }; }
  async findDeviceByStudent(studentId) { return this.devices.find((d) => d.studentId === studentId) ?? null; }
  async findDeviceByHash(deviceHash) { return this.devices.find((d) => d.deviceHash === deviceHash) ?? null; }
  async findPasskey(studentId) { return this.passkeys.find((p) => p.studentId === studentId) ?? null; }
  async createPasskey(passkey) {
    if (this.passkeys.some((p) => p.studentId === passkey.studentId || p.id === passkey.id)) return false;
    this.passkeys.push(passkey);
    return true;
  }
  async touchPasskey(id, counter) { this.passkeys.find((p) => p.id === id).counter = counter; }
}

function setup() {
  const clock = { now: new Date('2026-12-23T10:00:00Z') };
  const store = () => new ScanChallengeStore(120_000, () => clock.now);
  const repository = new FakeRepository();
  const verifications = store();
  const service = new PasskeyService({ repository, verifications, challenges: store(), publicUrl: ORIGIN });
  return { service, repository, verifications, clock, chip: new Authenticator(), key: scanKey() };
}

async function registered() {
  const ctx = setup();
  const { options } = await ctx.service.start('s1');
  await ctx.service.register('s1', ctx.key.proof(ctx.chip.register(options)));
  return ctx;
}

const refused = (promise) => assert.rejects(promise, { code: 'INVALID_INPUT' });

test('passkey: nothing to do when no open session asks for it', async () => {
  const { service, repository } = setup();
  repository.needed = false;
  assert.deepEqual(await service.start('s1'), { action: 'NONE' });
});

test('passkey: the first time registers, then confirms; each gives a one-time value for that student', async () => {
  const { service, repository, verifications, chip, key } = setup();
  const first = await service.start('s1');
  assert.equal(first.action, 'REGISTER');
  assert.equal(first.options.rp.id, 'attendly.example');
  assert.equal(first.options.authenticatorSelection.userVerification, 'required');
  const { verification } = await service.register('s1', key.proof(chip.register(first.options)));
  assert.equal(repository.passkeys.length, 1);
  assert.equal(verifications.consume(verification, 's2'), false);
  assert.equal(verifications.consume(verification, 's1'), true);

  const next = await service.start('s1');
  assert.equal(next.action, 'CONFIRM');
  assert.deepEqual(next.options.allowCredentials.map((c) => c.id), [b64(chip.id)]);
  const confirmed = await service.confirm('s1', { response: chip.confirm(next.options) });
  assert.equal(verifications.consume(confirmed.verification, 's1'), true);
  assert.equal(repository.passkeys[0].counter, 1);
});

test('passkey: an answer without the phone being unlocked is refused', async () => {
  const { service, repository, chip, key } = setup();
  const { options } = await service.start('s1');
  await refused(service.register('s1', key.proof(chip.register(options, { unlocked: false }))));
  assert.equal(repository.passkeys.length, 0);

  const ctx = await registered();
  const next = await ctx.service.start('s1');
  await refused(ctx.service.confirm('s1', { response: ctx.chip.confirm(next.options, { unlocked: false }) }));
});

test('passkey: another address, another challenge and an expired one are refused', async () => {
  const { service, chip, clock } = await registered();
  const { options } = await service.start('s1');
  await refused(service.confirm('s1', { response: chip.confirm(options, { origin: 'https://evil.example' }) }));
  await refused(service.confirm('s1', { response: chip.confirm({ ...options, challenge: b64(randomBytes(32)) }) }));
  const { options: othersOptions } = await service.start('s2');
  await refused(service.confirm('s1', { response: chip.confirm({ ...options, challenge: othersOptions.challenge }) }));
  const late = await service.start('s1');
  clock.now = new Date(clock.now.getTime() + 120_000);
  await refused(service.confirm('s1', { response: chip.confirm(late.options) }));
});

test('passkey: the Android app that the website trusts may answer, another app may not', async () => {
  const file = new URL('../../frontend/public/.well-known/assetlinks.json', import.meta.url);
  const [{ target }] = JSON.parse(readFileSync(file, 'utf8'));
  const appOrigin = (hex) => `android:apk-key-hash:${b64(Buffer.from(hex.replaceAll(':', ''), 'hex'))}`;
  for (const certificate of target.sha256_cert_fingerprints) {
    const { service, chip, key } = setup();
    const origin = appOrigin(certificate);
    const first = await service.start('s1');
    await service.register('s1', key.proof(chip.register(first.options, { origin })));
    // The same passkey works in the app and in the browser.
    await service.confirm('s1', { response: chip.confirm((await service.start('s1')).options, { origin }) });
    await service.confirm('s1', { response: chip.confirm((await service.start('s1')).options) });
    const { options } = await service.start('s1');
    const other = appOrigin(randomBytes(32).toString('hex'));
    await refused(service.confirm('s1', { response: chip.confirm(options, { origin: other }) }));
  }
});

test('passkey: a captured answer cannot be sent again, also not at the same time', async () => {
  const { service, chip } = await registered();
  const { options } = await service.start('s1');
  const response = chip.confirm(options);
  const results = await Promise.allSettled([service.confirm('s1', { response }), service.confirm('s1', { response })]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  await refused(service.confirm('s1', { response }));
});

test('passkey: somebody else’s passkey, or a forged signature, does not confirm the student', async () => {
  const { service, chip } = await registered();
  const { options } = await service.start('s1');
  const friend = new Authenticator();
  await refused(service.confirm('s1', { response: friend.confirm(options) }));
  friend.id = chip.id; // the id is not a secret, the key is
  await refused(service.confirm('s1', { response: friend.confirm(options) }));
  await refused(service.confirm('s2', { response: chip.confirm(options) }));
});

test('passkey: only the registered phone may add one; a friend with the password cannot', async () => {
  const { service, repository, chip, key } = setup();
  repository.devices.push({ studentId: 's1', deviceHash: key.fingerprint });
  const attempt = async (studentId, by) => {
    const { options } = await service.start(studentId);
    return service.register(studentId, by.proof(chip.register(options)));
  };
  await assert.rejects(attempt('s1', scanKey()), { reason: 'DEVICE_MISMATCH' });
  await assert.rejects(attempt('s2', key), { reason: 'DEVICE_SHARED' });
  assert.equal(repository.passkeys.length, 0);
  await attempt('s1', key);
  assert.equal(repository.passkeys.length, 1);
});

test('passkey: the scan key must sign exactly this registration', async () => {
  const { service, repository, chip, key } = setup();
  const { options } = await service.start('s1');
  const proof = key.proof(chip.register(options));
  const other = key.proof(new Authenticator().register(options));
  await assert.rejects(service.register('s1', { ...proof, signature: other.signature }), { reason: 'SIGNATURE_INVALID' });
  await assert.rejects(service.register('s1', { response: proof.response }), { reason: 'DEVICE_REQUIRED' });
  assert.equal(repository.passkeys.length, 0);
});

test('passkey: a second registration does not replace the first', async () => {
  const { service, repository, chip, key } = setup();
  const [a, b] = [await service.start('s1'), await service.start('s1')];
  await service.register('s1', key.proof(chip.register(a.options)));
  await assert.rejects(service.register('s1', key.proof(new Authenticator().register(b.options))), { code: 'INVALID_STATE' });
  assert.deepEqual(repository.passkeys.map((p) => p.id), [b64(chip.id)]);
});

test('passkey over HTTP: students only, bad shapes are 400, a full round gives a verification', async () => {
  const { service, chip, key } = setup();
  let role = 'STUDENT';
  const guard = {
    requireRole: (...roles) => (req, res, next) => {
      req.user = { id: 's1', role };
      return roles.includes(role) ? next() : res.status(403).json({});
    },
    currentUser: (req) => req.user,
  };
  const app = express();
  app.use(express.json());
  const controllers = [new AttendanceController(null, guard), guard, new PasskeyController(service, guard)];
  app.use('/api/attendance', AttendanceRoutes.create(...controllers));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const post = async (path, body = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/attendance/passkey/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    assert.equal((await post('register', { response: { id: '<x>' } })).status, 400);
    assert.equal((await post('confirm')).status, 400);
    const start = await post('start');
    assert.equal(start.body.action, 'REGISTER');
    const done = await post('register', key.proof(chip.register(start.body.options)));
    assert.equal(done.status, 201);
    assert.match(done.body.verification, /^[\w-]{43}$/);
    const again = await post('start');
    assert.equal((await post('confirm', { response: chip.confirm(again.body.options) })).status, 201);
    role = 'PROFESSOR';
    assert.equal((await post('start')).status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
