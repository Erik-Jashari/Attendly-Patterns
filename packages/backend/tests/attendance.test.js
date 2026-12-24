/* global fetch */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign, webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { minutesAttended, scanPayload } from '@attendly/shared';
import express from 'express';
import { errorHandler } from '../src/common/http/error-handler.js';
import { ActiveStudentRule } from '../src/business/attendance/ActiveStudentRule.js';
import { AttendanceService } from '../src/business/attendance/AttendanceService.js';
import { ChallengeRule } from '../src/business/attendance/ChallengeRule.js';
import { DeviceBindingRule } from '../src/business/attendance/DeviceBindingRule.js';
import { DuplicateScanRule } from '../src/business/attendance/DuplicateScanRule.js';
import { EarlierAttemptsRule } from '../src/business/attendance/EarlierAttemptsRule.js';
import { EnrollmentRule } from '../src/business/attendance/EnrollmentRule.js';
import { GeofenceRule } from '../src/business/attendance/GeofenceRule.js';
import { RiskScore } from '../src/business/attendance/RiskScore.js';
import { RiskSignal } from '../src/business/attendance/RiskSignal.js';
import { ScanChallengeStore } from '../src/business/attendance/ScanChallengeStore.js';
import { SameWeekVisitPolicy } from '../src/business/attendance/SameWeekVisitPolicy.js';
import { VisitService } from '../src/business/attendance/VisitService.js';
import { ScanValidator } from '../src/business/attendance/ScanValidator.js';
import { SignatureRule } from '../src/business/attendance/SignatureRule.js';
import { UserVerificationRule } from '../src/business/attendance/UserVerificationRule.js';
import { AttendanceController } from '../src/presentation/attendance/AttendanceController.js';
import { AttendanceRoutes } from '../src/presentation/attendance/AttendanceRoutes.js';
import { PasskeyController } from '../src/presentation/attendance/PasskeyController.js';

const START = new Date('2026-12-10T09:00:00Z');
const minutesAfterStart = (m, ms = 0) => new Date(START.getTime() + m * 60_000 + ms);

// The campus and points measured from it (1° latitude ≈ 111 195 m).
const CAMPUS = { id: 'loc-1', name: 'UBT Dukagjini', latitude: 42.6629, longitude: 21.1655, radiusMeters: 50 };
const metersNorth = (m, accuracy = 10) => ({
  latitude: CAMPUS.latitude + m / 111_195,
  longitude: CAMPUS.longitude,
  accuracy,
});
const INSIDE = metersNorth(20);

class FakeRepository {
  records = [];
  attempts = [];
  devices = [];
  students = new Map([['s1', { isActive: true }], ['s2', { isActive: true }]]);
  enrolled = ['s1', 's2'];
  requireLocation = true;
  registrationStart = START; // two weeks to register a phone from here

  async findStudent(id) { return this.students.get(id); }
  async isEnrolled(id) { return this.enrolled.includes(id); }
  async findHomeGroup() { return null; }
  async requiresLocation() { return this.requireLocation; }
  async findById(id) { return this.records.find((r) => r.id === id); }
  async findBySessionAndStudent(sessionId, studentId) {
    return this.records.find((r) => r.sessionId === sessionId && r.studentId === studentId);
  }
  async create(data) {
    // Check and insert without await in between, like the unique constraint in the database.
    if (this.records.some((r) => r.sessionId === data.sessionId && r.studentId === data.studentId)) {
      return null;
    }
    const record = { id: `r${this.records.length + 1}`, ...data };
    this.records.push(record);
    return record;
  }
  async createAbsentForMissing(sessionId) {
    const created = [];
    for (const studentId of this.enrolled) {
      if (await this.create({ sessionId, studentId, status: 'ABSENT', method: 'SYSTEM' })) created.push(studentId);
    }
    return created;
  }
  async changeStatus(id, from, to) {
    const record = this.records.find((r) => r.id === id && r.status === from);
    if (record) record.status = to;
    return Boolean(record);
  }
  async updateManual(id, from, data) {
    const record = this.records.find((r) => r.id === id && r.status === from);
    if (!record) return null;
    Object.assign(record, data);
    return record;
  }
  async settleReview(id, data) {
    const record = this.records.find((r) => r.id === id && r.reviewStatus === 'PENDING');
    if (!record) return null;
    return Object.assign(record, data);
  }
  async saveLeft(id, leftAt) {
    const record = this.records.find((r) => r.id === id && ['PRESENT', 'LATE'].includes(r.status));
    if (record) record.leftAt = leftAt;
    return Boolean(record);
  }
  async findFlaggedReasons(sessionId, studentId) {
    return this.attempts.filter((a) => a.sessionId === sessionId && a.studentId === studentId && a.flagged).map((a) => a.reason);
  }
  async findByStudent(studentId) { return this.records.filter((r) => r.studentId === studentId); }
  async findDeviceByStudent(studentId) { return this.devices.find((d) => d.studentId === studentId) ?? null; }
  async findDeviceByHash(deviceHash) { return this.devices.find((d) => d.deviceHash === deviceHash) ?? null; }
  async registerDevice(studentId, deviceHash) {
    if (this.devices.some((d) => d.studentId === studentId || d.deviceHash === deviceHash)) return null;
    const device = { studentId, deviceHash };
    this.devices.push(device);
    return device;
  }
  async touchDevice() {}
  async findRegistrationStart() { return this.registrationStart; }
  async deleteDeviceOfScan(sessionId, studentId) {
    const scan = this.attempts.findLast((a) => a.sessionId === sessionId && a.studentId === studentId && a.result === 'ACCEPTED');
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.studentId !== studentId || d.deviceHash !== scan?.deviceHash);
    return this.devices.length < before;
  }
  async deleteDevice(studentId) {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.studentId !== studentId);
    return this.devices.length < before;
  }
  async logAttempt(data) { this.attempts.push(data); }
  async findFlaggedAttempts(sessionId) { return this.attempts.filter((a) => a.sessionId === sessionId && a.flagged); }
}

class FakeAudit {
  entries = [];
  async record(entry) { this.entries.push(entry); }
}

function setup({
  at = minutesAfterStart(1), status = 'OPEN', campus = CAMPUS, lateAfterMinutes = 15, events = null,
  security = null, windowOpen = true, secondCheck = false,
} = {}) {
  const repository = new FakeRepository();
  const audit = new FakeAudit();
  const session = {
    id: 'c1', courseId: 'k1', professorId: 'p1', status, startTime: START, lateAfterMinutes, location: campus, security,
    isScanWindowOpen: () => windowOpen,
    isSecondCheckRunning: () => secondCheck,
  };
  const confirmed = [];
  const sessions = {
    async validateToken(value) {
      if (value === 'ok') return session;
      const reason = value === 'closed' ? 'SCAN_CLOSED' : 'INVALID_TOKEN';
      throw Object.assign(new Error('bad'), { name: 'InvalidTokenError', reason });
    },
    async getSession() { return session; },
    async confirmSecondCheck(sessionId, studentId) { confirmed.push(studentId); return true; },
  };
  const clock = { now: at };
  const challenges = new ScanChallengeStore(30_000, () => clock.now);
  const verifications = new ScanChallengeStore(120_000, () => clock.now);
  const validator = new ScanValidator([
    new ActiveStudentRule(repository),
    new EnrollmentRule(repository),
    new DuplicateScanRule(repository),
    new SignatureRule(),
    new ChallengeRule(challenges),
    new EarlierAttemptsRule(repository),
    new GeofenceRule(repository),
    new UserVerificationRule(verifications),
    new DeviceBindingRule(repository),
  ]);
  const service = new AttendanceService({ repository, sessions, validator, challenges, visits: new VisitService({ repository, policy: new SameWeekVisitPolicy() }), audit, events, now: () => clock.now });
  return { service, repository, audit, clock, confirmed, verifications };
}

/** One signing key per phone name, created on first use. */
const phones = new Map();
function phone(name, namedCurve = 'P-256') {
  if (!phones.has(name)) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve });
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    phones.set(name, {
      publicKey: spki.toString('base64url'),
      fingerprint: createHash('sha256').update(spki).digest('hex'),
      sign: (payload) =>
        sign('sha256', Buffer.from(payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
    });
  }
  return phones.get(name);
}

/** A signed scan from inside the room, on the student's own phone. `sent` overrides what arrives at the server. */
function scanFrom(service, studentId, { location = INSIDE, phoneName = `phone-of-${studentId}-0000`, sent = {}, challenge } = {}) {
  challenge ??= service.issueChallenge(studentId).challenge;
  const signed = phoneName && {
    publicKey: phone(phoneName).publicKey,
    signature: phone(phoneName).sign(scanPayload({ challenge, token: 'ok', location })),
  };
  return service.scan('ok', studentId, { location, challenge, ...signed, ip: '10.0.0.5', ...sent });
}

const rejects = (promise, reason) => assert.rejects(promise, { reason });
const PROFESSOR = { id: 'p1', ip: '10.0.0.1' };

// ---------- status and the original rules ----------

test('PRESENT up to exactly lateAfterMinutes after start', async () => {
  const { service } = setup({ at: minutesAfterStart(15) });
  const record = await scanFrom(service, 's1');
  assert.equal(record.status, 'PRESENT');
  assert.equal(record.method, 'QR');
});

test('LATE after lateAfterMinutes, taken from the session (not a constant)', async () => {
  assert.equal((await scanFrom(setup({ at: minutesAfterStart(15, 1) }).service, 's1')).status, 'LATE');
  assert.equal((await scanFrom(setup({ at: minutesAfterStart(6), lateAfterMinutes: 5 }).service, 's1')).status, 'LATE');
  assert.equal((await scanFrom(setup({ at: minutesAfterStart(25), lateAfterMinutes: 30 }).service, 's1')).status, 'PRESENT');
});

test('rejection reasons, and nothing is stored', async () => {
  const { service, repository } = setup();
  await rejects(service.scan('expired', 's1'), 'INVALID_TOKEN');
  repository.students.set('s1', { isActive: false });
  await rejects(scanFrom(service, 's1'), 'NOT_ACTIVE');
  repository.enrolled = [];
  await rejects(scanFrom(service, 's2'), 'NOT_ENROLLED');
  assert.equal(repository.records.length, 0);
});

test('a refused scan is a DomainError with code SCAN_REJECTED and the student message', async () => {
  const { service } = setup();
  await assert.rejects(service.scan('expired', 's1'), (err) => {
    assert.equal(err.code, 'SCAN_REJECTED');
    assert.equal(err.name, 'ScanRejectedError');
    assert.match(err.message, /QR/);
    return true;
  });
});

test('second scan is ALREADY_SCANNED, also when both are concurrent', async () => {
  const { service, repository } = setup();
  const results = await Promise.allSettled([scanFrom(service, 's1'), scanFrom(service, 's1')]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find((r) => r.reason).reason.reason, 'ALREADY_SCANNED');
  await rejects(scanFrom(service, 's1'), 'ALREADY_SCANNED');
  assert.equal(repository.records.length, 1);
});

// ---------- geofence ----------

test('geofence: inside the radius passes, outside is OUT_OF_RANGE, flagged, with the distance', async () => {
  const { service, repository } = setup();
  await scanFrom(service, 's1', { location: metersNorth(45, 5) });
  await rejects(scanFrom(service, 's2', { location: metersNorth(400, 10) }), 'OUT_OF_RANGE');
  const rejected = repository.attempts.at(-1);
  assert.equal(rejected.flagged, true);
  assert.ok(Math.abs(rejected.distanceMeters - 400) <= 1, `distance ${rejected.distanceMeters}`);
});

/** The outcome of one first scan from this position: the review status, or the refusal's reason. */
async function scanAt(meters, accuracy) {
  const { service, repository } = setup();
  try {
    const { reviewStatus, riskReasons } = await scanFrom(service, 's1', { location: metersNorth(meters, accuracy) });
    assert.equal(riskReasons.includes('LOCATION_UNCERTAIN'), reviewStatus === 'PENDING');
    assert.equal(repository.attempts[0].distanceMeters, meters);
    return reviewStatus ?? 'PRESENT';
  } catch (err) {
    return err.reason;
  }
}

test('geofence: an accuracy up to 25 m is added in full (radius 50 + 20 = 70 m)', async () => {
  assert.equal(await scanAt(70, 20), 'PRESENT');
  assert.equal(await scanAt(71, 20), 'OUT_OF_RANGE');
  assert.equal(await scanAt(75, 25), 'PRESENT');
  assert.equal(await scanAt(76, 25), 'OUT_OF_RANGE');
});

test('geofence: beyond 25 m of accuracy the scan needs review, up to radius + the full accuracy', async () => {
  assert.equal(await scanAt(75, 30), 'PRESENT');
  assert.equal(await scanAt(76, 30), 'PENDING');
  assert.equal(await scanAt(80, 30), 'PENDING');
  assert.equal(await scanAt(81, 30), 'OUT_OF_RANGE');
  assert.equal(await scanAt(40, 60), 'PRESENT', 'bad GPS but clearly inside');
});

test('geofence: 140 m away claiming 100 m of error is no longer simply present', async () => {
  assert.equal(await scanAt(140, 100), 'PENDING');
  assert.equal(await scanAt(151, 100), 'OUT_OF_RANGE');
});

test('geofence: missing location or accuracy worse than 100 m is refused (not flagged)', async () => {
  const { service, repository } = setup();
  await rejects(scanFrom(service, 's1', { location: null }), 'LOCATION_REQUIRED');
  await rejects(scanFrom(service, 's1', { location: metersNorth(0, 101) }), 'LOCATION_INACCURATE');
  assert.deepEqual(repository.attempts.map((a) => a.flagged), [false, false]);
});

test('geofence is skipped when the course does not require it or the location has no position', async () => {
  const off = setup();
  off.repository.requireLocation = false;
  await scanFrom(off.service, 's1', { location: null });

  const noPosition = setup({ campus: { ...CAMPUS, latitude: null, longitude: null } });
  await scanFrom(noPosition.service, 's1', { location: null });
});

test('haversine distance matches a known value (Prishtina → Prizren ≈ 56 km)', () => {
  const d = GeofenceRule.distanceMeters({ latitude: 42.6629, longitude: 21.1655 }, { latitude: 42.2139, longitude: 20.7397 });
  assert.ok(d > 55_000 && d < 63_000, `distance ${d}`);
  assert.equal(GeofenceRule.distanceMeters(CAMPUS, CAMPUS), 0);
});

// ---------- signature ----------

test('signature: a signature made by a browser (WebCrypto) is accepted', async () => {
  const { service, repository } = setup();
  const { publicKey, privateKey } = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const base64url = (buffer) => Buffer.from(buffer).toString('base64url');
  const { challenge } = service.issueChallenge('s1');
  const payload = Buffer.from(scanPayload({ challenge, token: 'ok', location: INSIDE }));
  await service.scan('ok', 's1', {
    location: INSIDE,
    challenge,
    publicKey: base64url(await webcrypto.subtle.exportKey('spki', publicKey)),
    signature: base64url(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, payload)),
  });
  assert.equal(repository.records.length, 1);
});

test('signature: changed data, a copied public key or a missing signature is refused, flagged, registers nothing', async () => {
  const { service, repository } = setup();
  const { challenge } = service.issueChallenge('s1');
  const otherToken = phone('phone-of-s1-0000').sign(scanPayload({ challenge, token: 'other', location: INSIDE }));
  const forged = [
    { location: metersNorth(10) }, // the position was changed after signing
    { location: null },
    { challenge, signature: otherToken }, // signed for another QR code
    { publicKey: phone('victim-phone').publicKey }, // public key copied, private key missing
    { challenge }, // a valid challenge, swapped in after signing
    { challenge: null },
    { signature: null },
    { signature: 'A'.repeat(86) },
  ];
  for (const sent of forged) await rejects(scanFrom(service, 's1', { sent }), 'SIGNATURE_INVALID');
  assert.ok(repository.attempts.every((a) => a.flagged));
  assert.equal(repository.devices.length, 0);
  assert.equal(repository.records.length, 0);
});

test('signature: a malformed key or another curve is refused', async () => {
  const { service } = setup();
  await rejects(scanFrom(service, 's1', { sent: { publicKey: 'A'.repeat(122) } }), 'SIGNATURE_INVALID');
  phone('p384-phone', 'P-384');
  await rejects(scanFrom(service, 's1', { phoneName: 'p384-phone' }), 'SIGNATURE_INVALID');
});

// ---------- one-time challenge ----------

test('challenge: works once; sending the same signed scan again is refused', async () => {
  const { service, repository } = setup();
  const { challenge } = service.issueChallenge('s1');
  await scanFrom(service, 's1', { challenge });
  repository.records = []; // so that DuplicateScanRule is not what stops the replay
  await rejects(scanFrom(service, 's1', { challenge }), 'CHALLENGE_INVALID');
  assert.equal(repository.records.length, 0);
});

test('challenge: a refused scan uses it up too', async () => {
  const { service } = setup();
  const { challenge } = service.issueChallenge('s1');
  await rejects(scanFrom(service, 's1', { challenge, location: metersNorth(400) }), 'OUT_OF_RANGE');
  await rejects(scanFrom(service, 's1', { challenge }), 'CHALLENGE_INVALID');
});

test('challenge: valid just under 30 s, expired at 30 s (not flagged)', async () => {
  const { service, repository, clock } = setup();
  const issuedAt = clock.now.getTime();
  const first = service.issueChallenge('s1');
  const second = service.issueChallenge('s2');
  assert.equal(first.expiresAt.getTime(), issuedAt + 30_000);
  clock.now = new Date(issuedAt + 29_999);
  await scanFrom(service, 's1', { challenge: first.challenge });
  clock.now = new Date(issuedAt + 30_000);
  await rejects(scanFrom(service, 's2', { challenge: second.challenge }), 'CHALLENGE_INVALID');
  assert.equal(repository.attempts.at(-1).flagged, false);
});

test('challenge: unknown or another student\'s is refused, and stays usable for its owner', async () => {
  const { service } = setup();
  const { challenge } = service.issueChallenge('s1');
  await rejects(scanFrom(service, 's2', { challenge }), 'CHALLENGE_INVALID');
  await rejects(scanFrom(service, 's2', { challenge: 'A'.repeat(43) }), 'CHALLENGE_INVALID');
  await scanFrom(service, 's1', { challenge });
});

test('challenge: two parallel scans with the same challenge give one success', async () => {
  const { service, repository } = setup();
  const { challenge } = service.issueChallenge('s1');
  const results = await Promise.allSettled([scanFrom(service, 's1', { challenge }), scanFrom(service, 's1', { challenge })]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find((r) => r.reason).reason.reason, 'CHALLENGE_INVALID');
  assert.equal(repository.records.length, 1);
});

test('challenge over HTTP: ask, sign, scan; the same request again is refused', async () => {
  const { service, repository } = setup();
  const guard = {
    requireRole: () => (req, _res, next) => { req.user = { id: 's1' }; next(); },
    currentUser: (req) => req.user,
  };
  const app = express();
  app.use(express.json());
  app.use('/api/attendance', AttendanceRoutes.create(new AttendanceController(service, guard), guard, new PasskeyController(null, guard)));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const post = async (path, body) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/attendance${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const issued = await post('/challenge');
    assert.equal(issued.status, 201);
    const { challenge } = issued.body;
    const { publicKey, sign: signPayload } = phone('phone-of-s1-0000');
    const scan = {
      token: 'ok', challenge, publicKey, location: INSIDE,
      signature: signPayload(scanPayload({ challenge, token: 'ok', location: INSIDE })),
    };
    assert.equal((await post('/scan', scan)).status, 201);
    repository.records = [];
    const replay = await post('/scan', scan);
    assert.equal(replay.status, 400);
    assert.equal(replay.body.reason, 'CHALLENGE_INVALID');
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

// ---------- risk score and review ----------

const riskOf = ({ reviewStatus, riskScore, riskReasons }) => ({ reviewStatus, riskScore, riskReasons: [...riskReasons] });

/** s1's account was tried on s2's phone, then s1 scans with their own: 40 + 10 points, needs review. */
async function pendingReview(options) {
  const context = setup(options);
  await scanFrom(context.service, 's2');
  await rejects(scanFrom(context.service, 's1', { phoneName: 'phone-of-s2-0000' }), 'DEVICE_SHARED');
  const record = await scanFrom(context.service, 's1');
  return { ...context, record };
}

test('risk score: needs review from exactly 40 points; clean passes give no reason', () => {
  const score = (...points) => new RiskScore(points.map((p) => (p ? new RiskSignal(p, `R${p}`) : RiskSignal.NONE)));
  assert.equal(score(0, 39).needsReview, false);
  assert.equal(score(20, 19).needsReview, false);
  assert.equal(score(20, 0, 20).needsReview, true);
  assert.deepEqual([...score(0, 10, 20).reasons], ['R10', 'R20']);
});

test('risk: a new phone gives 10 points, a known phone none; both simply present', async () => {
  const { service, repository } = setup();
  const first = await scanFrom(service, 's1');
  assert.deepEqual(riskOf(first), { reviewStatus: null, riskScore: 10, riskReasons: ['NEW_DEVICE'] });
  repository.records = [];
  assert.deepEqual(riskOf(await scanFrom(service, 's1')), { reviewStatus: null, riskScore: 0, riskReasons: [] });
});

test('risk: an earlier attempt from outside the room adds 20, not enough for a review', async () => {
  const { service } = setup();
  await rejects(scanFrom(service, 's1', { location: metersNorth(400) }), 'OUT_OF_RANGE');
  assert.deepEqual(riskOf(await scanFrom(service, 's1')), {
    reviewStatus: null, riskScore: 30, riskReasons: ['EARLIER_OUT_OF_RANGE', 'NEW_DEVICE'],
  });
});

test('risk: an earlier attempt on another phone needs review; the status stays PRESENT or LATE', async () => {
  const { record } = await pendingReview();
  assert.equal(record.status, 'PRESENT');
  assert.deepEqual(riskOf(record), {
    reviewStatus: 'PENDING', riskScore: 50, riskReasons: ['EARLIER_DEVICE_CONFLICT', 'NEW_DEVICE'],
  });
  assert.equal((await pendingReview({ at: minutesAfterStart(20) })).record.status, 'LATE');

  const mismatch = setup();
  mismatch.repository.devices.push({ studentId: 's1', deviceHash: phone('phone-of-s1-0000').fingerprint });
  await rejects(scanFrom(mismatch.service, 's1', { phoneName: 'friend-phone' }), 'DEVICE_MISMATCH');
  assert.equal((await scanFrom(mismatch.service, 's1')).reviewStatus, 'PENDING');
});

test('risk: attempts of other students or sessions do not count', async () => {
  const { service, repository } = setup();
  repository.attempts.push({ sessionId: 'other', studentId: 's1', flagged: true, reason: 'DEVICE_SHARED' });
  await rejects(scanFrom(service, 's2', { location: metersNorth(400) }), 'OUT_OF_RANGE');
  assert.equal((await scanFrom(service, 's1')).riskScore, 10);
});

test('risk: a refusal stops the later rules', async () => {
  const ran = [];
  const rule = (name, check) => ({ check: async () => { ran.push(name); return check(); } });
  const validator = new ScanValidator([
    rule('a', () => RiskSignal.NONE),
    rule('b', () => { throw new Error('refused'); }),
    rule('c', () => RiskSignal.NONE),
  ]);
  await assert.rejects(validator.validate({}), /refused/);
  assert.deepEqual(ran, ['a', 'b']);
});

test('review: confirming keeps the status and is audited; a second decision is refused', async () => {
  const { service, audit, record } = await pendingReview();
  const listener = new RecordingListener();
  service.addAbsencesRecordedListener(listener);
  const confirmed = await service.reviewRecord(record.id, 'CONFIRMED', undefined, PROFESSOR);
  assert.deepEqual([confirmed.status, confirmed.reviewStatus, confirmed.method], ['PRESENT', 'CONFIRMED', 'QR']);
  assert.equal(audit.entries.at(-1).action, 'attendance.review');
  assert.equal(audit.entries.at(-1).details.decision, 'CONFIRMED');
  assert.equal(listener.events.length, 0);
  await assert.rejects(service.reviewRecord(record.id, 'REJECTED', 'nuk ishte', PROFESSOR), { name: 'InvalidStateError' });
  assert.equal(audit.entries.length, 1);
});

test('review: rejecting needs a note, makes the student ABSENT, warns the listeners and publishes', async () => {
  const events = new RecordingPublisher();
  const { service, audit, record } = await pendingReview({ events });
  const listener = new RecordingListener();
  service.addAbsencesRecordedListener(listener);
  await assert.rejects(service.reviewRecord(record.id, 'REJECTED', ' ', PROFESSOR), { name: 'InvalidInputError' });
  const rejected = await service.reviewRecord(record.id, 'REJECTED', ' Nuk ishte në sallë ', PROFESSOR);
  assert.deepEqual(
    [rejected.status, rejected.reviewStatus, rejected.method, rejected.markedById, rejected.note],
    ['ABSENT', 'REJECTED', 'MANUAL', 'p1', 'Nuk ishte në sallë'],
  );
  assert.deepEqual([audit.entries[0].details.from, audit.entries[0].details.to], ['PRESENT', 'ABSENT']);
  assert.deepEqual(listener.events.map((e) => e.studentIds), [['s1']]);
  assert.deepEqual(events.events.at(-1).data, { studentId: 's1', status: 'ABSENT' });
});

test('review: only the professor of the session, a valid decision and a scan that waits for it', async () => {
  const { service, repository, record } = await pendingReview();
  await assert.rejects(service.reviewRecord(record.id, 'CONFIRMED', undefined, { id: 'other' }), { name: 'ForbiddenError' });
  await assert.rejects(service.reviewRecord(record.id, 'PENDING', undefined, PROFESSOR), { name: 'InvalidInputError' });
  await assert.rejects(service.reviewRecord('missing', 'CONFIRMED', undefined, PROFESSOR), { name: 'NotFoundError' });
  const clean = repository.records.find((r) => r.studentId === 's2');
  await assert.rejects(service.reviewRecord(clean.id, 'REJECTED', 'arsye', PROFESSOR), { name: 'InvalidStateError' });
  assert.equal(record.reviewStatus, 'PENDING');
});

test('review: of two simultaneous decisions only one counts', async () => {
  const { service, audit, record } = await pendingReview();
  const results = await Promise.allSettled([
    service.reviewRecord(record.id, 'CONFIRMED', undefined, PROFESSOR),
    service.reviewRecord(record.id, 'REJECTED', 'nuk ishte', PROFESSOR),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(audit.entries.length, 1);
});

test('review: a manual status change settles it', async () => {
  const late = await pendingReview();
  assert.equal((await late.service.changeStatus(late.record.id, 'LATE', 'erdhi vonë', PROFESSOR)).reviewStatus, 'CONFIRMED');
  const absent = await pendingReview();
  assert.equal((await absent.service.changeStatus(absent.record.id, 'ABSENT', 'nuk ishte', PROFESSOR)).reviewStatus, 'REJECTED');
});

// ---------- late phone registration ----------

const DAYS = 24 * 60 * 60 * 1000;

test('late phone: 10 points until just before 14 days, needs review from 14 days', async () => {
  const at = minutesAfterStart(1);
  const firstScan = async (registrationStart) => {
    const { service, repository } = setup({ at });
    repository.registrationStart = registrationStart;
    return riskOf(await scanFrom(service, 's1'));
  };
  const inTime = { reviewStatus: null, riskScore: 10, riskReasons: ['NEW_DEVICE'] };
  assert.deepEqual(await firstScan(new Date(at.getTime() - 14 * DAYS + 1)), inTime);
  assert.deepEqual(await firstScan(null), inTime);
  assert.deepEqual(await firstScan(new Date(at.getTime() - 14 * DAYS)), {
    reviewStatus: 'PENDING', riskScore: 40, riskReasons: ['LATE_DEVICE'],
  });
});

test('late phone: a phone registered in time stays at 0 points; after a reset it is late', async () => {
  const { service, repository, clock } = setup();
  await scanFrom(service, 's1');
  repository.records = [];
  clock.now = new Date(START.getTime() + 60 * DAYS);
  assert.equal((await scanFrom(service, 's1')).riskScore, 0);
  repository.records = [];
  await service.resetDevice('s1');
  assert.equal((await scanFrom(service, 's1')).reviewStatus, 'PENDING');
});

async function lateScan() {
  const context = setup();
  context.repository.registrationStart = new Date(START.getTime() - 30 * DAYS);
  const record = await scanFrom(context.service, 's1', { phoneName: 'friend-browser' });
  assert.equal(context.repository.devices.length, 1);
  return { ...context, record };
}

test('late phone: rejecting forgets it, so the student can register their own', async () => {
  const { service, repository, audit, record } = await lateScan();
  await service.reviewRecord(record.id, 'REJECTED', 'nuk ishte në sallë', PROFESSOR);
  assert.equal(repository.devices.length, 0);
  assert.equal(audit.entries[0].details.deviceRemoved, true);
  repository.records = [];
  assert.equal((await scanFrom(service, 's1')).reviewStatus, 'PENDING');
});

test('late phone: changing the pending scan to ABSENT forgets it too; confirming or LATE keeps it', async () => {
  const absent = await lateScan();
  await absent.service.changeStatus(absent.record.id, 'ABSENT', 'nuk ishte', PROFESSOR);
  assert.equal(absent.repository.devices.length, 0);
  const late = await lateScan();
  await late.service.changeStatus(late.record.id, 'LATE', 'erdhi vonë', PROFESSOR);
  assert.equal(late.repository.devices.length, 1);
  const confirmed = await lateScan();
  await confirmed.service.reviewRecord(confirmed.record.id, 'CONFIRMED', undefined, PROFESSOR);
  assert.equal(confirmed.repository.devices.length, 1);
  await confirmed.service.changeStatus(confirmed.record.id, 'ABSENT', 'u largua herët', PROFESSOR);
  assert.equal(confirmed.repository.devices.length, 1, 'a confirmed phone stays');
});

test('late phone: rejecting keeps a phone that was registered later, or long before', async () => {
  const later = await lateScan();
  later.repository.devices = [{ studentId: 's1', deviceHash: phone('own-new-phone').fingerprint }];
  await later.service.reviewRecord(later.record.id, 'REJECTED', 'nuk ishte', PROFESSOR);
  assert.equal(later.repository.devices.length, 1);

  const known = setup();
  known.repository.devices.push({ studentId: 's1', deviceHash: phone('phone-of-s1-0000').fingerprint });
  const record = await scanFrom(known.service, 's1', { location: metersNorth(140, 100) });
  await known.service.reviewRecord(record.id, 'REJECTED', 'nuk ishte', PROFESSOR);
  assert.equal(known.repository.devices.length, 1);
});

test('students see that a scan waits for review, but not the points or the reasons', async () => {
  const pending = { id: 'r1', status: 'PRESENT', reviewStatus: 'PENDING', riskScore: 50, riskReasons: ['NEW_DEVICE'] };
  const controller = new AttendanceController(
    { scan: async () => pending, getStudentRecords: async () => [pending] },
    { currentUser: () => ({ id: 's1' }) },
  );
  const sent = [];
  const res = { status() { return this; }, json(body) { sent.push(body); } };
  await controller.scan({ body: { token: 'ok' } }, res);
  await controller.myAttendance({}, res);
  const visible = { id: 'r1', status: 'PRESENT', reviewStatus: 'PENDING' };
  assert.deepEqual(sent, [visible, [visible]]);
});

// ---------- device binding ----------

test('device: the first accepted scan registers the device; only its key fingerprint is stored', async () => {
  const { service, repository } = setup();
  await scanFrom(service, 's1', { phoneName: 'phone-of-s1-0000' });
  assert.equal(repository.devices.length, 1);
  assert.equal(repository.devices[0].deviceHash, phone('phone-of-s1-0000').fingerprint);
  assert.match(repository.devices[0].deviceHash, /^[0-9a-f]{64}$/);
});

test('device: a scan without a key is DEVICE_REQUIRED', async () => {
  const { service } = setup();
  await rejects(scanFrom(service, 's1', { phoneName: null }), 'DEVICE_REQUIRED');
});

test('device: a second student on the same phone is DEVICE_SHARED and flagged', async () => {
  const { service, repository } = setup();
  await scanFrom(service, 's1', { phoneName: 'shared-phone-00000' });
  await rejects(scanFrom(service, 's2', { phoneName: 'shared-phone-00000' }), 'DEVICE_SHARED');
  const attempt = repository.attempts.at(-1);
  assert.equal(attempt.flagged, true);
  assert.equal(attempt.studentId, 's2');
  assert.equal(repository.devices.length, 1, 's2 did not get the phone');
});

test('device: the same student on another phone is DEVICE_MISMATCH until an admin resets it', async () => {
  const { service, repository } = setup();
  repository.devices.push({ studentId: 's1', deviceHash: phone('old-phone-0000000').fingerprint });
  await rejects(scanFrom(service, 's1', { phoneName: 'new-phone-0000000' }), 'DEVICE_MISMATCH');
  assert.equal(repository.attempts.at(-1).flagged, true);

  assert.equal(await service.resetDevice('s1'), true);
  assert.equal(await service.resetDevice('s1'), false);
  await scanFrom(service, 's1', { phoneName: 'new-phone-0000000' });
});

test('device: a scan refused by another rule does not register the device', async () => {
  const { service, repository } = setup();
  await rejects(scanFrom(service, 's1', { location: metersNorth(500) }), 'OUT_OF_RANGE');
  assert.equal(repository.devices.length, 0);
});

// ---------- scan log ----------

test('every attempt is logged: accepted, each refusal, and an invalid code (session unknown)', async () => {
  const { service, repository } = setup();
  await scanFrom(service, 's1');
  await rejects(scanFrom(service, 's1'), 'ALREADY_SCANNED');
  await rejects(service.scan('forged', 's2', { ip: '10.0.0.9' }), 'INVALID_TOKEN');

  assert.deepEqual(
    repository.attempts.map(({ result, reason, sessionId }) => ({ result, reason, sessionId })),
    [
      { result: 'ACCEPTED', reason: null, sessionId: 'c1' },
      { result: 'REJECTED', reason: 'ALREADY_SCANNED', sessionId: 'c1' },
      { result: 'REJECTED', reason: 'INVALID_TOKEN', sessionId: null },
    ],
  );
  const accepted = repository.attempts[0];
  assert.equal(accepted.ip, '10.0.0.5');
  assert.equal(accepted.latitude, INSIDE.latitude);
  assert.equal(accepted.accuracy, INSIDE.accuracy);
  assert.equal(accepted.deviceHash, phone('phone-of-s1-0000').fingerprint);
});

test('a failing log write never changes the answer to the student', async (t) => {
  const { service, repository } = setup();
  repository.logAttempt = async () => { throw new Error('db down'); };
  const logged = t.mock.method(globalThis.console, 'error', () => {});
  assert.equal((await scanFrom(service, 's1')).status, 'PRESENT');
  assert.equal(logged.mock.callCount(), 1);
});

test('flagged attempts: only for the professor of the session', async () => {
  const { service } = setup();
  await scanFrom(service, 's1', { phoneName: 'shared-phone-00000' });
  await rejects(scanFrom(service, 's2', { phoneName: 'shared-phone-00000' }), 'DEVICE_SHARED');
  const flagged = await service.getFlaggedAttempts('c1', 'p1');
  assert.deepEqual(flagged.map((a) => a.reason), ['DEVICE_SHARED']);
  await assert.rejects(service.getFlaggedAttempts('c1', 'other'), { name: 'ForbiddenError' });
});

// ---------- manual marks ----------

test('manual mark: MANUAL record with the professor and the note, audited', async () => {
  const { service, audit } = setup();
  const record = await service.markManually('c1', 's2', 'PRESENT', ' Telefoni pa bateri ', PROFESSOR);
  assert.deepEqual(
    { status: record.status, method: record.method, markedById: record.markedById, note: record.note, scannedAt: record.scannedAt },
    { status: 'PRESENT', method: 'MANUAL', markedById: 'p1', note: 'Telefoni pa bateri', scannedAt: null },
  );
  assert.equal(audit.entries.length, 1);
  assert.equal(audit.entries[0].action, 'attendance.mark');
  assert.equal(audit.entries[0].ip, '10.0.0.1');
});

test('manual mark: note required, EXCUSED not allowed, own session, enrolled, no record yet', async () => {
  const { service, repository, audit } = setup();
  await assert.rejects(service.markManually('c1', 's1', 'PRESENT', ' ', PROFESSOR), { name: 'InvalidInputError' });
  await assert.rejects(service.markManually('c1', 's1', 'EXCUSED', 'arsye', PROFESSOR), { name: 'InvalidInputError' });
  await assert.rejects(service.markManually('c1', 's1', 'PRESENT', 'arsye', { id: 'other' }), { name: 'ForbiddenError' });
  repository.enrolled = ['s2'];
  await assert.rejects(service.markManually('c1', 's1', 'PRESENT', 'arsye', PROFESSOR), { name: 'InvalidStateError' });
  await service.markManually('c1', 's2', 'LATE', 'arsye', PROFESSOR);
  await assert.rejects(service.markManually('c1', 's2', 'PRESENT', 'arsye', PROFESSOR), { name: 'InvalidStateError' });
  assert.equal(audit.entries.length, 1);
});

test('manual mark is refused for a session that was never opened', async () => {
  const { service } = setup({ status: 'SCHEDULED' });
  await assert.rejects(service.markManually('c1', 's1', 'PRESENT', 'arsye', PROFESSOR), { name: 'InvalidStateError' });
});

test('change status: audited with before/after; EXCUSED and same status are refused', async () => {
  const { service, repository, audit } = setup({ status: 'CLOSED' });
  await repository.createAbsentForMissing('c1');
  const changed = await service.changeStatus('r1', 'PRESENT', 'Ishte në klasë, skanimi dështoi', PROFESSOR);
  assert.equal(changed.status, 'PRESENT');
  assert.equal(changed.method, 'MANUAL');
  assert.deepEqual(
    { action: audit.entries[0].action, from: audit.entries[0].details.from, to: audit.entries[0].details.to },
    { action: 'attendance.change', from: 'ABSENT', to: 'PRESENT' },
  );
  await assert.rejects(service.changeStatus('r1', 'PRESENT', 'arsye', PROFESSOR), { name: 'InvalidStateError' });
  await service.markExcused('r2');
  await assert.rejects(service.changeStatus('r2', 'PRESENT', 'arsye', PROFESSOR), { name: 'InvalidStateError' });
  await assert.rejects(service.changeStatus('r1', 'LATE', 'arsye', { id: 'other' }), { name: 'ForbiddenError' });
  await assert.rejects(service.changeStatus('missing', 'LATE', 'arsye', PROFESSOR), { name: 'NotFoundError' });
});

// ---------- closing, excusing, reading ----------

test('closing a session creates SYSTEM absences exactly once', async () => {
  const { service, repository } = setup({ status: 'CLOSED' });
  await service.onSessionClosed('c1');
  await service.onSessionClosed('c1');
  assert.deepEqual(repository.records.map((r) => `${r.status}/${r.method}`), ['ABSENT/SYSTEM', 'ABSENT/SYSTEM']);
});

test('absences are not created for a session that is still open', async () => {
  const { service } = setup();
  await assert.rejects(service.onSessionClosed('c1'), { name: 'InvalidStateError' });
});

test('only ABSENT can become EXCUSED', async () => {
  const { service, repository } = setup();
  const present = await scanFrom(service, 's1');
  await assert.rejects(service.markExcused(present.id), { name: 'InvalidStateError' });
  await assert.rejects(service.markExcused('missing'), { name: 'NotFoundError' });
  await repository.createAbsentForMissing('c1');
  await service.markExcused('r2');
  assert.equal((await service.getRecord('r2')).status, 'EXCUSED');
});

test('period must be ordered; session records only for its professor', async () => {
  const { service } = setup();
  await assert.rejects(service.getRecords('k1', new Date(2), new Date(1)), { name: 'InvalidInputError' });
  await assert.rejects(service.getSessionRecords('c1', 'other'), { name: 'ForbiddenError' });
  await assert.rejects(service.getSessionRoster('c1', 'other'), { name: 'ForbiddenError' });
});

// ---------- AbsencesRecordedListener (Observer, Phase 6) ----------

class RecordingListener {
  events = [];
  async onAbsencesRecorded(event) { this.events.push(event); }
}

test('closing a session tells the listeners which students became ABSENT, only once', async () => {
  const { service } = setup({ status: 'CLOSED' });
  const listener = new RecordingListener();
  service.addAbsencesRecordedListener(listener);
  service.addAbsencesRecordedListener(listener); // registered twice → notified once
  await service.onSessionClosed('c1');
  await service.onSessionClosed('c1'); // nothing new → no event
  assert.deepEqual(listener.events, [{ sessionId: 'c1', courseId: 'k1', studentIds: ['s1', 's2'] }]);
});

test('a manual ABSENT (mark or change) fires the event; other statuses do not', async () => {
  const { service } = setup({ status: 'CLOSED' });
  const listener = new RecordingListener();
  service.addAbsencesRecordedListener(listener);
  await service.markManually('c1', 's1', 'ABSENT', 'nuk ishte në klasë', PROFESSOR);
  const present = await service.markManually('c1', 's2', 'PRESENT', 'skanimi dështoi', PROFESSOR);
  await service.changeStatus(present.id, 'ABSENT', 'u largua herët', PROFESSOR);
  await service.changeStatus(present.id, 'LATE', 'erdhi me vonesë', PROFESSOR);
  assert.deepEqual(listener.events.map((e) => e.studentIds), [['s1'], ['s2']]);
});

test('a failing listener is logged and neither stops the others nor undoes the absences', async (t) => {
  const { service, repository } = setup({ status: 'CLOSED' });
  const errors = t.mock.method(globalThis.console, 'error', () => {});
  const after = new RecordingListener();
  service.addAbsencesRecordedListener({ onAbsencesRecorded: async () => { throw new Error('boom'); } });
  service.addAbsencesRecordedListener(after);
  await service.onSessionClosed('c1');
  assert.equal(after.events.length, 1);
  assert.equal(repository.records.length, 2);
  assert.equal(errors.mock.callCount(), 1);
});

test('addAbsencesRecordedListener rejects an object without onAbsencesRecorded', () => {
  const { service } = setup();
  assert.throws(() => service.addAbsencesRecordedListener({}), { name: 'InvalidInputError' });
  assert.throws(() => service.addAbsencesRecordedListener(null), { name: 'InvalidInputError' });
});

// ---------- live events (Phase 7) ----------

class RecordingPublisher {
  events = [];
  publish(topic, type, data) { this.events.push({ topic, type, data }); }
}

test('live events: an accepted scan and a manual change publish ATTENDANCE on the session topic', async () => {
  const events = new RecordingPublisher();
  const { service } = setup({ events });
  const record = await scanFrom(service, 's1');
  await service.changeStatus(record.id, 'ABSENT', 'u largua herët', PROFESSOR);
  assert.deepEqual(events.events, [
    { topic: 'session:c1', type: 'attendance', data: { studentId: 's1', status: 'PRESENT' } },
    { topic: 'session:c1', type: 'attendance', data: { studentId: 's1', status: 'ABSENT' } },
  ]);
});

test('live events: a flagged attempt publishes FLAGGED after it is logged; a plain rejection publishes nothing', async () => {
  const events = new RecordingPublisher();
  const { service, repository } = setup({ events });
  let loggedBeforePublish = null;
  events.publish = function (topic, type, data) {
    loggedBeforePublish = repository.attempts.length;
    this.events.push({ topic, type, data });
  };
  await scanFrom(service, 's1');
  await rejects(scanFrom(service, 's2', { phoneName: 'phone-of-s1-0000' }), 'DEVICE_SHARED');
  await rejects(service.scan('expired', 's2'), 'INVALID_TOKEN');
  assert.deepEqual(events.events.map((e) => e.type), ['attendance', 'flagged']);
  assert.deepEqual(events.events[1].data, { studentId: 's2', reason: 'DEVICE_SHARED' });
  assert.equal(loggedBeforePublish, 2); // the flagged attempt was already in the log
});

test('live events: closing a session publishes one ATTENDANCE with the number of absences', async () => {
  const events = new RecordingPublisher();
  const { service } = setup({ status: 'CLOSED', events });
  await service.onSessionClosed('c1');
  await service.onSessionClosed('c1');
  assert.deepEqual(events.events.map((e) => e.data), [{ absences: 2 }]);
});

// ---------- security levels: scan window, second check, location by level ----------

test('scanning time over: SCAN_CLOSED and nothing stored, also when the sessions module says so', async () => {
  const { service, repository } = setup({ windowOpen: false });
  await rejects(scanFrom(service, 's1'), 'SCAN_CLOSED');
  await rejects(service.scan('closed', 's1'), 'SCAN_CLOSED');
  assert.equal(repository.records.length, 0);
});

test('second check: a marked student scans again and is confirmed; the record is unchanged', async () => {
  const { service, repository, confirmed } = setup({ secondCheck: true, windowOpen: false });
  repository.records.push({ id: 'r1', sessionId: 'c1', studentId: 's1', status: 'LATE' });
  const result = await scanFrom(service, 's1');
  assert.deepEqual([result.status, result.secondCheck], ['LATE', true]);
  assert.deepEqual(confirmed, ['s1']);
  assert.equal(repository.records.length, 1);
  assert.equal(repository.attempts[0].result, 'ACCEPTED');
});

test('second check: nobody new gets in after the scan window, and the other rules still apply', async () => {
  const closed = setup({ secondCheck: true, windowOpen: false });
  await rejects(scanFrom(closed.service, 's2'), 'SCAN_CLOSED');
  assert.equal(closed.repository.devices.length, 0, 'a refused scan registers no phone');

  const far = setup({ secondCheck: true });
  far.repository.records.push({ id: 'r1', sessionId: 'c1', studentId: 's1', status: 'PRESENT' });
  await rejects(scanFrom(far.service, 's1', { location: metersNorth(500) }), 'OUT_OF_RANGE');
  assert.deepEqual(far.confirmed, []);
});

test('second check: a first scan during the check also confirms; an ABSENT record is not confirmed', async () => {
  const { service, repository, confirmed } = setup({ secondCheck: true });
  await scanFrom(service, 's1');
  assert.deepEqual(confirmed, ['s1']);
  repository.records.push({ id: 'r9', sessionId: 'c1', studentId: 's2', status: 'ABSENT' });
  await rejects(scanFrom(service, 's2'), 'ALREADY_SCANNED');
  assert.deepEqual(confirmed, ['s1']);
  // A rejected scan's phone is forgotten; the second check must not register it again.
  assert.deepEqual(repository.devices.map((d) => d.studentId), ['s1']);
});

// ---------- exit scan ----------

const CHECK_OUT = { checkOut: true };

test('exit scan: a later scan stores when the student left; the last one counts and the status stays', async () => {
  const { service, repository, clock } = setup({ security: CHECK_OUT, at: minutesAfterStart(20) });
  await scanFrom(service, 's1');
  clock.now = minutesAfterStart(50);
  const result = await scanFrom(service, 's1');
  assert.deepEqual([result.checkOut, result.status, result.leftAt], [true, 'LATE', minutesAfterStart(50)]);
  clock.now = minutesAfterStart(88);
  await scanFrom(service, 's1');
  assert.equal(repository.records.length, 1);
  assert.deepEqual(repository.records[0].leftAt, minutesAfterStart(88));
  assert.equal(minutesAttended(repository.records[0], START), 68);
});

test('exit scan: the same scan twice within a minute is not an exit', async () => {
  const { service, repository, clock } = setup({ security: CHECK_OUT });
  await scanFrom(service, 's1');
  clock.now = new Date(clock.now.getTime() + 59_999);
  await rejects(scanFrom(service, 's1'), 'ALREADY_SCANNED');
  assert.equal(repository.records[0].leftAt, undefined);
  clock.now = new Date(clock.now.getTime() + 1);
  assert.equal((await scanFrom(service, 's1')).checkOut, true);
});

test('exit scan: works after the entry window, but nobody new gets in and the other rules still apply', async () => {
  const { service, repository } = setup({ security: CHECK_OUT, windowOpen: false });
  await rejects(scanFrom(service, 's2'), 'SCAN_CLOSED');
  repository.records.push({ id: 'r1', sessionId: 'c1', studentId: 's1', status: 'PRESENT', scannedAt: START });
  await rejects(scanFrom(service, 's1', { location: metersNorth(500) }), 'OUT_OF_RANGE');
  assert.equal(repository.records[0].leftAt, undefined);
  assert.equal((await scanFrom(service, 's1')).checkOut, true);
});

test('exit scan: an absent student cannot leave, and during the second check a scan only confirms', async () => {
  const absent = setup({ security: CHECK_OUT });
  absent.repository.records.push({ id: 'r1', sessionId: 'c1', studentId: 's1', status: 'ABSENT' });
  await rejects(scanFrom(absent.service, 's1'), 'ALREADY_SCANNED');

  const check = setup({ security: CHECK_OUT, secondCheck: true });
  check.repository.records.push({ id: 'r1', sessionId: 'c1', studentId: 's1', status: 'PRESENT', scannedAt: START });
  const result = await scanFrom(check.service, 's1');
  assert.deepEqual([result.secondCheck, result.checkOut, check.confirmed], [true, undefined, ['s1']]);
});

test('minutesAttended: counted from the start of the lesson; null without both scans', () => {
  const early = { scannedAt: minutesAfterStart(-10), leftAt: minutesAfterStart(45, 59_000) };
  assert.equal(minutesAttended(early, START), 45);
  assert.equal(minutesAttended({ scannedAt: START.toISOString(), leftAt: null }, START.toISOString()), null);
  assert.equal(minutesAttended({ scannedAt: null, leftAt: START }, START), null);
});

test('geofence: a security level with location checks it even if the course does not require it', async () => {
  const { service, repository } = setup({ security: { location: true } });
  repository.requireLocation = false;
  await rejects(scanFrom(service, 's1', { location: null }), 'LOCATION_REQUIRED');
});

// ---------- face, fingerprint or PIN (passkey) ----------

const STRICT = { userVerification: true };

test('user verification: a session that asks for it refuses a scan without one, and registers nothing', async () => {
  const { service, repository, verifications } = setup({ security: STRICT });
  await rejects(scanFrom(service, 's1'), 'VERIFICATION_REQUIRED');
  await rejects(scanFrom(service, 's1', { sent: { verification: 'x'.repeat(43) } }), 'VERIFICATION_REQUIRED');
  const other = verifications.issue('s2').challenge;
  await rejects(scanFrom(service, 's1', { sent: { verification: other } }), 'VERIFICATION_REQUIRED');
  assert.equal(repository.devices.length + repository.records.length, 0);
  assert.ok(repository.attempts.every((a) => !a.flagged));
});

test('user verification: a fresh one is accepted once and expires after 2 minutes', async () => {
  const { service, repository, verifications, clock } = setup({ security: STRICT });
  const old = verifications.issue('s1').challenge;
  clock.now = new Date(clock.now.getTime() + 120_000);
  await rejects(scanFrom(service, 's1', { sent: { verification: old } }), 'VERIFICATION_REQUIRED');
  const verification = verifications.issue('s1').challenge;
  await scanFrom(service, 's1', { sent: { verification } });
  assert.equal(repository.records.length, 1);
  assert.equal(verifications.consume(verification, 's1'), false);
});

test('user verification: a scan refused for its location does not use it up', async () => {
  const { service, verifications } = setup({ security: STRICT });
  const verification = verifications.issue('s1').challenge;
  await rejects(scanFrom(service, 's1', { location: metersNorth(400), sent: { verification } }), 'OUT_OF_RANGE');
  await scanFrom(service, 's1', { sent: { verification } });
});

test('user verification: the second check asks for a new one; other sessions ignore it', async () => {
  const { service, repository, verifications } = setup({ security: STRICT, secondCheck: true });
  await scanFrom(service, 's1', { sent: { verification: verifications.issue('s1').challenge } });
  repository.records[0].status = 'PRESENT';
  await rejects(scanFrom(service, 's1'), 'VERIFICATION_REQUIRED');
  await scanFrom(setup({ security: { userVerification: false } }).service, 's1');
});
