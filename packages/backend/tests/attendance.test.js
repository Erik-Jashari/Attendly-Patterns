import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActiveStudentRule } from '../src/business/attendance/ActiveStudentRule.js';
import { AttendanceService } from '../src/business/attendance/AttendanceService.js';
import { DeviceBindingRule } from '../src/business/attendance/DeviceBindingRule.js';
import { DuplicateScanRule } from '../src/business/attendance/DuplicateScanRule.js';
import { EnrollmentRule } from '../src/business/attendance/EnrollmentRule.js';
import { GeofenceRule } from '../src/business/attendance/GeofenceRule.js';
import { ScanValidator } from '../src/business/attendance/ScanValidator.js';

const START = new Date('2026-12-10T09:00:00Z');
const minutesAfterStart = (m, ms = 0) => new Date(START.getTime() + m * 60_000 + ms);

// Room A1 and points measured from it (1° latitude ≈ 111 195 m).
const ROOM = { id: 'room-a1', name: 'A1', latitude: 42.6629, longitude: 21.1655, radiusMeters: 50 };
const metersNorth = (m, accuracy = 10) => ({
  latitude: ROOM.latitude + m / 111_195,
  longitude: ROOM.longitude,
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

  async findStudent(id) { return this.students.get(id); }
  async isEnrolled(id) { return this.enrolled.includes(id); }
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
  async findDeviceByStudent(studentId) { return this.devices.find((d) => d.studentId === studentId) ?? null; }
  async findDeviceByHash(deviceHash) { return this.devices.find((d) => d.deviceHash === deviceHash) ?? null; }
  async registerDevice(studentId, deviceHash) {
    if (this.devices.some((d) => d.studentId === studentId || d.deviceHash === deviceHash)) return null;
    const device = { studentId, deviceHash };
    this.devices.push(device);
    return device;
  }
  async touchDevice() {}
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
  at = minutesAfterStart(1), status = 'OPEN', room = ROOM, lateAfterMinutes = 15, events = null,
  security = null, windowOpen = true, secondCheck = false,
} = {}) {
  const repository = new FakeRepository();
  const audit = new FakeAudit();
  const session = {
    id: 'c1', courseId: 'k1', professorId: 'p1', status, startTime: START, lateAfterMinutes, room, security,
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
  const validator = new ScanValidator([
    new ActiveStudentRule(repository),
    new EnrollmentRule(repository),
    new DuplicateScanRule(repository),
    new GeofenceRule(repository),
    new DeviceBindingRule(repository),
  ]);
  const service = new AttendanceService({ repository, sessions, validator, audit, events, now: () => at });
  return { service, repository, audit, confirmed };
}

/** A scan from inside the room, on the student's own phone. */
const scanFrom = (service, studentId, origin = {}) =>
  service.scan('ok', studentId, { location: INSIDE, deviceId: `phone-of-${studentId}-0000`, ip: '10.0.0.5', ...origin });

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

test('geofence: the phone accuracy is added to the radius (radius 50 + accuracy 30 = 80 m)', async () => {
  const { service } = setup();
  await scanFrom(service, 's1', { location: metersNorth(75, 30) });
  await rejects(scanFrom(service, 's2', { location: metersNorth(85, 30) }), 'OUT_OF_RANGE');
});

test('geofence: missing location or accuracy worse than 100 m is refused (not flagged)', async () => {
  const { service, repository } = setup();
  await rejects(scanFrom(service, 's1', { location: null }), 'LOCATION_REQUIRED');
  await rejects(scanFrom(service, 's1', { location: metersNorth(0, 101) }), 'LOCATION_INACCURATE');
  assert.deepEqual(repository.attempts.map((a) => a.flagged), [false, false]);
});

test('geofence is skipped when the course does not require it or the room has no position', async () => {
  const off = setup();
  off.repository.requireLocation = false;
  await scanFrom(off.service, 's1', { location: null });

  const noPosition = setup({ room: { ...ROOM, latitude: null, longitude: null } });
  await scanFrom(noPosition.service, 's1', { location: null });
});

test('haversine distance matches a known value (Prishtina → Prizren ≈ 56 km)', () => {
  const d = GeofenceRule.distanceMeters({ latitude: 42.6629, longitude: 21.1655 }, { latitude: 42.2139, longitude: 20.7397 });
  assert.ok(d > 55_000 && d < 63_000, `distance ${d}`);
  assert.equal(GeofenceRule.distanceMeters(ROOM, ROOM), 0);
});

// ---------- device binding ----------

test('device: the first accepted scan registers the device; only its hash is stored', async () => {
  const { service, repository } = setup();
  await scanFrom(service, 's1', { deviceId: 'phone-of-s1-0000' });
  assert.equal(repository.devices.length, 1);
  assert.equal(repository.devices[0].deviceHash, AttendanceService.hashDevice('phone-of-s1-0000'));
  assert.notEqual(repository.devices[0].deviceHash, 'phone-of-s1-0000');
});

test('device: a scan without a device id is DEVICE_REQUIRED', async () => {
  const { service } = setup();
  await rejects(scanFrom(service, 's1', { deviceId: null }), 'DEVICE_REQUIRED');
});

test('device: a second student on the same phone is DEVICE_SHARED and flagged', async () => {
  const { service, repository } = setup();
  await scanFrom(service, 's1', { deviceId: 'shared-phone-00000' });
  await rejects(scanFrom(service, 's2', { deviceId: 'shared-phone-00000' }), 'DEVICE_SHARED');
  const attempt = repository.attempts.at(-1);
  assert.equal(attempt.flagged, true);
  assert.equal(attempt.studentId, 's2');
  assert.equal(repository.devices.length, 1, 's2 did not get the phone');
});

test('device: the same student on another phone is DEVICE_MISMATCH until an admin resets it', async () => {
  const { service, repository } = setup();
  repository.devices.push({ studentId: 's1', deviceHash: AttendanceService.hashDevice('old-phone-0000000') });
  await rejects(scanFrom(service, 's1', { deviceId: 'new-phone-0000000' }), 'DEVICE_MISMATCH');
  assert.equal(repository.attempts.at(-1).flagged, true);

  assert.equal(await service.resetDevice('s1'), true);
  assert.equal(await service.resetDevice('s1'), false);
  await scanFrom(service, 's1', { deviceId: 'new-phone-0000000' });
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
  assert.equal(accepted.deviceHash, AttendanceService.hashDevice('phone-of-s1-0000'));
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
  await scanFrom(service, 's1', { deviceId: 'shared-phone-00000' });
  await rejects(scanFrom(service, 's2', { deviceId: 'shared-phone-00000' }), 'DEVICE_SHARED');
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
  await rejects(scanFrom(service, 's2', { deviceId: 'phone-of-s1-0000' }), 'DEVICE_SHARED');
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
});

test('geofence: a security level with location checks it even if the course does not require it', async () => {
  const { service, repository } = setup({ security: { location: true } });
  repository.requireLocation = false;
  await rejects(scanFrom(service, 's1', { location: null }), 'LOCATION_REQUIRED');
});
