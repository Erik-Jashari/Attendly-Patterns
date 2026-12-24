// One test for each row of the cheating table in docs/plan.md ("How students will try to cheat"), run
// through the real sessions, attendance and justifications services. A test that starts with "KNOWN LIMIT"
// shows an attack that still gets through, so the documents stay honest: when a new check stops it, that
// test fails and must be changed.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { HeadcountResult, compareHeadcount, scanPayload } from '@attendly/shared';
import { ActiveStudentRule } from '../src/business/attendance/ActiveStudentRule.js';
import { AttendanceService } from '../src/business/attendance/AttendanceService.js';
import { ChallengeRule } from '../src/business/attendance/ChallengeRule.js';
import { DeviceBindingRule } from '../src/business/attendance/DeviceBindingRule.js';
import { DuplicateScanRule } from '../src/business/attendance/DuplicateScanRule.js';
import { EarlierAttemptsRule } from '../src/business/attendance/EarlierAttemptsRule.js';
import { EnrollmentRule } from '../src/business/attendance/EnrollmentRule.js';
import { GeofenceRule } from '../src/business/attendance/GeofenceRule.js';
import { ScanChallengeStore } from '../src/business/attendance/ScanChallengeStore.js';
import { SameWeekVisitPolicy } from '../src/business/attendance/SameWeekVisitPolicy.js';
import { VisitService } from '../src/business/attendance/VisitService.js';
import { ScanValidator } from '../src/business/attendance/ScanValidator.js';
import { SignatureRule } from '../src/business/attendance/SignatureRule.js';
import { UserVerificationRule } from '../src/business/attendance/UserVerificationRule.js';
import { HeadcountService } from '../src/business/reports/HeadcountService.js';
import { JustificationsService } from '../src/business/justifications/JustificationsService.js';
import { CourseTeaching } from '../src/business/sessions/CourseTeaching.js';
import { QrTokenFactory } from '../src/business/sessions/QrTokenFactory.js';
import { SessionsService } from '../src/business/sessions/SessionsService.js';

const START = new Date('2026-12-10T09:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const PROFESSOR = { id: 'p1', role: 'PROFESSOR', ip: '10.0.0.1' };
const ROOM = { id: 'room-a1', name: 'A1' };
const CAMPUS = { id: 'loc-1', name: 'UBT Dukagjini', latitude: 42.6629, longitude: 21.1655, radiusMeters: 50 };
const metersAway = (m) => ({ latitude: CAMPUS.latitude + m / 111_195, longitude: CAMPUS.longitude, accuracy: 10 });
const IN_CLASS = metersAway(10);
const AT_HOME = metersAway(4000);

class FakeSessionsRepository {
  sessions = new Map();
  tokens = [];
  confirmations = [];
  security = null;

  async findById(id) { return this.sessions.get(id) ?? null; }
  async findCourseSecurity() {
    return { id: 'k1', requireLocation: false, lateAfterMinutes: 15, professors: [{ id: 'p1' }], security: this.security };
  }
  async updateStatusIf(id, from, to, extra = {}) {
    return this.updateIf(id, from, { ...extra, status: to });
  }
  async updateIf(id, status, data) {
    const row = this.sessions.get(id);
    if (row?.status !== status) return false;
    this.sessions.set(id, { ...row, ...data });
    return true;
  }
  async saveToken(sessionId, value, createdAt, lifetime) {
    const row = { id: `t${this.tokens.length + 1}`, sessionId, value, createdAt, lifetime };
    this.tokens.push(row);
    return row;
  }
  async findLatestToken(sessionId) { return this.tokens.findLast((t) => t.sessionId === sessionId) ?? null; }
  async findTokenByValue(value) {
    const token = this.tokens.find((t) => t.value === value);
    return token ? { ...token, session: this.sessions.get(token.sessionId) } : null;
  }
  async saveSecondCheck(sessionId, studentId) { this.confirmations.push({ sessionId, studentId }); }
  async findSecondChecks(sessionId) { return this.confirmations.filter((c) => c.sessionId === sessionId); }
}

class FakeAttendanceRepository {
  records = [];
  attempts = [];
  devices = [];

  async findStudent() { return { isActive: true }; }
  async isEnrolled() { return true; }
  async findHomeGroup() { return null; }
  async requiresLocation() { return false; }
  async findRegistrationStart() { return START; }
  async findById(id) { return this.records.find((r) => r.id === id) ?? null; }
  async findBySessionAndStudent(sessionId, studentId) {
    return this.records.find((r) => r.sessionId === sessionId && r.studentId === studentId) ?? null;
  }
  async findBySession(sessionId) { return this.records.filter((r) => r.sessionId === sessionId); }
  async create(data) {
    if (await this.findBySessionAndStudent(data.sessionId, data.studentId)) return null;
    const record = { id: `r${this.records.length + 1}`, ...data };
    this.records.push(record);
    return record;
  }
  async findDeviceByStudent(studentId) { return this.devices.find((d) => d.studentId === studentId) ?? null; }
  async findDeviceByHash(deviceHash) { return this.devices.find((d) => d.deviceHash === deviceHash) ?? null; }
  async registerDevice(studentId, deviceHash) {
    const device = { studentId, deviceHash };
    this.devices.push(device);
    return device;
  }
  async touchDevice() {}
  async deleteDevice(studentId) {
    this.devices = this.devices.filter((d) => d.studentId !== studentId);
    return true;
  }
  async logAttempt(data) { this.attempts.push(data); }
  async findFlaggedReasons(sessionId, studentId) {
    return this.attempts.filter((a) => a.flagged && a.sessionId === sessionId && a.studentId === studentId).map((a) => a.reason);
  }
}

/** The signing key of one browser. It never leaves it, so nobody else can sign with it. */
class Browser {
  #privateKey;
  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    this.publicKey = spki.toString('base64url');
    this.fingerprint = createHash('sha256').update(spki).digest('hex');
    this.#privateKey = privateKey;
  }
  sign(payload) {
    return sign('sha256', Buffer.from(payload), { key: this.#privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  }
}

/** A university with one course on the Standard level (unless `overrides` change it) and a class that is open. */
async function openClass({ overrides = {} } = {}) {
  const clock = { now: new Date(START.getTime() + 60_000) };
  const now = () => clock.now;
  const audit = { entries: [], async record(entry) { this.entries.push(entry); } };
  const sessionsRepository = new FakeSessionsRepository();
  sessionsRepository.security = { level: 'STANDARD', overrides };
  const sessions = new SessionsService({
    repository: sessionsRepository,
    tokenFactory: new QrTokenFactory('attack-tests-secret-0123456789', now),
    now,
    random: (_min, max) => max, // the surprise check comes late, so a test can start it first
  });

  const repository = new FakeAttendanceRepository();
  const challenges = new ScanChallengeStore(30_000, now);
  const validator = new ScanValidator([ // the same rules in the same order as in app.js
    new ActiveStudentRule(repository),
    new EnrollmentRule(repository),
    new DuplicateScanRule(repository),
    new SignatureRule(),
    new ChallengeRule(challenges),
    new EarlierAttemptsRule(repository),
    new GeofenceRule(repository),
    new UserVerificationRule(new ScanChallengeStore(120_000, now)),
    new DeviceBindingRule(repository),
  ]);
  const attendance = new AttendanceService({ repository, sessions, validator, challenges, visits: new VisitService({ repository, policy: new SameWeekVisitPolicy() }), audit, now });

  const open = async (id, startTime) => {
    sessionsRepository.sessions.set(id, {
      id, courseId: 'k1', professorId: 'p1', date: new Date(startTime.toISOString().slice(0, 10)), startTime,
      endTime: new Date(startTime.getTime() + 90 * 60_000), room: { ...ROOM, location: CAMPUS }, roomId: ROOM.id, lateAfterMinutes: 15, status: 'SCHEDULED',
    });
    await sessions.openSession(id, 'p1');
  };
  await open('c1', START);

  return {
    sessions, attendance, repository, audit, clock,
    /** A later class of the same course. */
    async openAfterDays(id, days) {
      const start = new Date(START.getTime() + days * DAY_MS);
      clock.now = new Date(start.getTime() + 60_000);
      await open(id, start);
    },
    /** What a camera reads from the projector: `count` codes in a row. */
    async readScreen(sessionId = 'c1', count = 2) {
      const codes = [];
      for (let i = 0; i < count; i++) {
        clock.now = new Date(clock.now.getTime() + 5250);
        codes.push((await sessions.getCurrentToken(sessionId)).value);
      }
      return codes.join('~');
    },
    /** The scan request of the Attendly page. `sent` changes what arrives at the server. */
    scan(studentId, browser, codes, location = IN_CLASS, sent = {}) {
      const { challenge } = attendance.issueChallenge(studentId);
      const signature = browser.sign(scanPayload({ challenge, token: codes, location }));
      return attendance.scan(codes, studentId, { location, challenge, publicKey: browser.publicKey, signature, ip: '10.0.0.5', ...sent });
    },
  };
}

const refused = (promise, reason) => assert.rejects(promise, { name: 'ScanRejectedError', reason });

test('attack 1, photo of the QR sent to a friend at home: one code is not enough, and home is not the room', async () => {
  const uni = await openClass();
  await refused(uni.scan('s1', new Browser(), await uni.readScreen('c1', 1)), 'INVALID_TOKEN');

  await refused(uni.scan('s1', new Browser(), await uni.readScreen(), AT_HOME), 'OUT_OF_RANGE');
  assert.equal(uni.repository.attempts.at(-1).flagged, true);
  assert.equal(uni.repository.records.length, 0);
});

test('attack 2, the code text copied and sent: seconds later it is too old, even in the room', async () => {
  const uni = await openClass();
  const copied = await uni.readScreen();
  uni.clock.now = new Date(uni.clock.now.getTime() + 10_000);
  await refused(uni.scan('s1', new Browser(), copied), 'INVALID_TOKEN');
});

test('attack 3, live video call: the codes are fresh, the location gives it away', async () => {
  const uni = await openClass();
  await refused(uni.scan('s1', new Browser(), await uni.readScreen(), AT_HOME), 'OUT_OF_RANGE');
});

test('KNOWN LIMIT, attack 3 in a course without location: the live video call is accepted', async () => {
  const uni = await openClass({ overrides: { location: false } });
  const record = await uni.scan('s1', new Browser(), await uni.readScreen(), AT_HOME);
  assert.deepEqual([record.status, record.reviewStatus], ['PRESENT', null]);
});

test('KNOWN LIMIT, attack 4, fake GPS with forwarded live codes: accepted; only a later check can show it', async () => {
  const uni = await openClass();
  const record = await uni.scan('s1', new Browser(), await uni.readScreen(), IN_CLASS); // the location is invented
  assert.deepEqual([record.status, record.reviewStatus], ['PRESENT', null]);
});

test('attack 5, a friend logs in as you in their own browser: refused and flagged', async () => {
  const uni = await openClass();
  const friendsPhone = new Browser();
  await uni.scan('friend', friendsPhone, await uni.readScreen());
  await refused(uni.scan('s1', friendsPhone, await uni.readScreen()), 'DEVICE_SHARED');
  assert.equal(uni.repository.attempts.at(-1).flagged, true);
});

test('attack 6, a second browser or private tab: refused once you have a phone, reviewed after two weeks', async () => {
  const uni = await openClass();
  await uni.scan('s1', new Browser(), await uni.readScreen());
  await uni.openAfterDays('c2', 14);
  await refused(uni.scan('s1', new Browser(), await uni.readScreen('c2')), 'DEVICE_MISMATCH');

  const record = await uni.scan('never-scanned', new Browser(), await uni.readScreen('c2'));
  assert.equal(record.reviewStatus, 'PENDING');
  assert.deepEqual(record.riskReasons, ['LATE_DEVICE']);
});

test('KNOWN LIMIT, attack 6 in the first two weeks by a student with no phone yet: accepted with 10 points', async () => {
  const uni = await openClass();
  await uni.scan('friend', new Browser(), await uni.readScreen());
  const record = await uni.scan('s1', new Browser(), await uni.readScreen()); // a private tab on the friend's phone
  assert.deepEqual([record.reviewStatus, record.riskScore, record.riskReasons], [null, 10, ['NEW_DEVICE']]);
});

test('attack 7, the device id copied to another phone: useless without the private key', async () => {
  const uni = await openClass();
  const mine = new Browser();
  await uni.scan('s1', mine, await uni.readScreen());
  await uni.openAfterDays('c2', 1);
  await refused(uni.scan('s1', new Browser(), await uni.readScreen('c2'), IN_CLASS, { publicKey: mine.publicKey }), 'SIGNATURE_INVALID');
  assert.equal(uni.repository.attempts.at(-1).flagged, true);
});

test('attack 8, asking for a "new phone" again and again: every new phone goes to review', async () => {
  const uni = await openClass();
  await uni.scan('s1', new Browser(), await uni.readScreen());
  for (const [id, days] of [['c2', 15], ['c3', 16], ['c4', 17]]) {
    await uni.attendance.resetDevice('s1'); // the number of resets itself is not limited
    await uni.openAfterDays(id, days);
    assert.equal((await uni.scan('s1', new Browser(), await uni.readScreen(id))).reviewStatus, 'PENDING');
  }
});

test('attack 9, a script instead of the app: no key, another key, a changed or a repeated request are refused', async () => {
  const uni = await openClass();
  const mine = new Browser();
  await uni.scan('s1', mine, await uni.readScreen());
  await uni.openAfterDays('c2', 1);

  await refused(uni.attendance.scan(await uni.readScreen('c2'), 's1', { location: IN_CLASS }), 'DEVICE_REQUIRED');
  await refused(uni.scan('s1', new Browser(), await uni.readScreen('c2')), 'DEVICE_MISMATCH');
  // Signed at home, then the location is changed on the way.
  await refused(uni.scan('s1', mine, await uni.readScreen('c2'), AT_HOME, { location: IN_CLASS }), 'SIGNATURE_INVALID');

  // A captured request, sent again after its first use was refused for the location.
  const codes = await uni.readScreen('c2');
  const { challenge } = uni.attendance.issueChallenge('s1');
  const captured = {
    location: AT_HOME, challenge, publicKey: mine.publicKey,
    signature: mine.sign(scanPayload({ challenge, token: codes, location: AT_HOME })),
  };
  await refused(uni.attendance.scan(codes, 's1', captured), 'OUT_OF_RANGE');
  await refused(uni.attendance.scan(codes, 's1', captured), 'CHALLENGE_INVALID');
});

test('attack 10, scan and walk out: the second check shows who is no longer there', async () => {
  const uni = await openClass({ overrides: { secondCheck: true } });
  const honest = new Browser();
  await uni.scan('stays', honest, await uni.readScreen());
  await uni.scan('leaves', new Browser(), await uni.readScreen());

  await uni.sessions.startSecondCheck('c1', 'p1');
  await uni.scan('stays', honest, await uni.readScreen());
  assert.deepEqual(await uni.sessions.getSecondCheck('c1', 'p1'), { studentIds: ['stays'] });
});

test('KNOWN LIMIT, attack 11, scan from the corridor: within the GPS error it is accepted', async () => {
  const uni = await openClass();
  const record = await uni.scan('s1', new Browser(), await uni.readScreen(), metersAway(55));
  assert.deepEqual([record.status, record.reviewStatus], ['PRESENT', null]);
});

test('attack 12, your unlocked phone given to a friend: the scan passes, the headcount shows one too many', async () => {
  const uni = await openClass({ overrides: { headcount: true } });
  const yourPhone = new Browser();
  await uni.scan('s1', yourPhone, await uni.readScreen());
  await uni.openAfterDays('c2', 7);
  const record = await uni.scan('s1', yourPhone, await uni.readScreen('c2')); // held by the friend
  assert.deepEqual([record.reviewStatus, record.riskScore], [null, 0]);
  await uni.scan('friend', new Browser(), await uni.readScreen('c2'));

  const counts = new Map();
  const headcount = new HeadcountService({
    repository: { async save(id, count) { counts.set(id, count); } },
    attendance: uni.attendance,
    sessions: uni.sessions,
  });
  const { count } = await headcount.saveHeadcount('c2', 1, PROFESSOR); // only the friend sits there
  assert.deepEqual(compareHeadcount(count), { result: HeadcountResult.TOO_MANY_MARKED, difference: 1 });
});

test('attack 13, the professor persuaded to mark you by hand: needs a note and leaves an audit entry', async () => {
  const uni = await openClass();
  await assert.rejects(uni.attendance.markManually('c1', 's1', 'PRESENT', '', PROFESSOR), { name: 'InvalidInputError' });
  const record = await uni.attendance.markManually('c1', 's1', 'PRESENT', 'Telefoni pa bateri', PROFESSOR);
  assert.deepEqual([record.method, record.markedById], ['MANUAL', 'p1']);
  const [entry] = uni.audit.entries;
  assert.deepEqual([entry.actorId, entry.details.studentId, entry.details.note], ['p1', 's1', 'Telefoni pa bateri']);
});

test('attack 14, a forged medical document: it changes nothing until a professor of the course decides', async () => {
  const absence = { id: 'r1', studentId: 's1', sessionId: 'c1', status: 'ABSENT' };
  const rows = [];
  const service = new JustificationsService({
    repository: {
      async create(data) {
        rows.push({ id: 'j1', status: 'PENDING', submittedAt: START, ...data });
        return rows[0];
      },
      async findById() { return rows[0]; },
      async findCourse() { return { id: 'k1', code: 'DEV101', name: 'Lënda', justificationDeadlineDays: 7 }; },
      async decideIf(_id, from, data) {
        if (rows[0].status !== from) return false;
        Object.assign(rows[0], data);
        return true;
      },
    },
    attendance: { async getRecord() { return absence; }, async markExcused() { absence.status = 'EXCUSED'; } },
    sessions: {
      async getSession() { return { id: 'c1', courseId: 'k1', date: new Date('2026-12-10'), startTime: START }; },
      async getTeaching() { return new CourseTeaching({ professorIds: ['p1'], lessons: [], sessions: [] }); },
    },
    now: () => new Date(START.getTime() + DAY_MS),
  });
  const forged = { name: 'raport.pdf', data: Buffer.from('%PDF-1.7 forged') };
  await service.submit('s1', { recordId: 'r1', reason: 'Isha i sëmurë, kam raport.' }, forged);
  assert.equal(absence.status, 'ABSENT');

  await assert.rejects(service.approve('j1', { id: 'p2', role: 'PROFESSOR' }), { name: 'ForbiddenError' });
  await service.reject('j1', PROFESSOR, 'Dokumenti nuk është i vërtetë.');
  assert.equal(absence.status, 'ABSENT');
});
