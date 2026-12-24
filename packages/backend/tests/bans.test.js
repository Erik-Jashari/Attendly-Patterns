/* global console */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AttendanceService } from '../src/business/attendance/AttendanceService.js';
import { BanRule } from '../src/business/attendance/BanRule.js';
import { BanService } from '../src/business/attendance/BanService.js';
import { EnrollmentRule } from '../src/business/attendance/EnrollmentRule.js';
import { RiskSignal } from '../src/business/attendance/RiskSignal.js';
import { SameWeekVisitPolicy } from '../src/business/attendance/SameWeekVisitPolicy.js';
import { ScanChallengeStore } from '../src/business/attendance/ScanChallengeStore.js';
import { ScanValidator } from '../src/business/attendance/ScanValidator.js';
import { VisitService } from '../src/business/attendance/VisitService.js';
import { ForbiddenError, InvalidInputError, InvalidStateError, NotFoundError } from '../src/common/errors/domain-errors.js';

const START = new Date('2026-12-10T09:00:00Z');
const PROF = { id: 'p1', role: 'PROFESSOR', ip: '10.0.0.1' };
const OTHER_PROF = { id: 'p2', role: 'PROFESSOR' };
const ADMIN = { id: 'a1', role: 'ADMIN' };
const NAMES = {
  p1: { title: 'Dr.', firstName: 'Arta', lastName: 'Krasniqi', staffType: 'PROFESSOR' },
  p2: { title: null, firstName: 'Blin', lastName: 'Hoti', staffType: 'ASSISTANT' },
};

function setup({ security = null, secondCheck = false, notify } = {}) {
  const rows = [];
  const same = (a, b) => a.courseId === b.courseId && a.professorId === b.professorId && a.studentId === b.studentId;
  const view = (row) => row && { ...row, course: { code: 'K1', name: 'Lënda' }, professor: NAMES[row.professorId] };
  const bans = {
    find: async (key) => view(rows.find((row) => same(row, key))) ?? null,
    findByProfessor: async (courseId, professorId) => rows.filter((r) => r.courseId === courseId && r.professorId === professorId).map(view),
    findByStudent: async (studentId) => rows.filter((r) => r.studentId === studentId).map(view),
    create: async (data) => {
      if (rows.some((row) => same(row, data))) return null;
      rows.push({ ...data, createdAt: START });
      return view(rows.at(-1));
    },
    delete: async (key) => {
      const index = rows.findIndex((row) => same(row, key));
      if (index >= 0) rows.splice(index, 1);
      return index >= 0;
    },
    teaches: async (professorId) => professorId in NAMES,
    isEnrolled: async (studentId) => studentId !== 'stranger',
  };

  const records = [];
  const attempts = [];
  const phones = [];
  const events = [];
  const warned = [];
  const session = (id, professorId) => ({
    id, courseId: 'k1', professorId, status: 'OPEN', startTime: START, date: START, lateAfterMinutes: 15, groups: [], security,
    isScanWindowOpen: () => true, isSecondCheckRunning: () => secondCheck,
  });
  const sessions = { mine: session('mine', 'p1'), theirs: session('theirs', 'p2') };
  const repository = {
    isEnrolled: async () => true,
    isPaymentOverdue: async (id) => id === 's2',
    findHomeGroup: async () => null,
    findBySessionAndStudent: async (sessionId, studentId) => records.find((r) => r.sessionId === sessionId && r.studentId === studentId),
    create: async (data) => (records.push({ id: `r${records.length + 1}`, ...data }), records.at(-1)),
    createAbsentForMissing: async (sessionId) => {
      const missing = ['s1', 's2'].filter((id) => !records.some((r) => r.sessionId === sessionId && r.studentId === id));
      for (const studentId of missing) records.push({ id: `r${records.length + 1}`, sessionId, studentId, status: 'ABSENT' });
      return missing;
    },
    findWithSessions: async () => [],
    saveLeft: async (id, leftAt) => Boolean(Object.assign(records.find((r) => r.id === id), { leftAt })),
    logAttempt: async (data) => attempts.push(data),
  };
  const confirmed = [];
  const registersPhone = { check: async ({ studentId }) => (phones.push(studentId), RiskSignal.NONE) }; // last, like DeviceBindingRule
  const clock = { now: START };
  const attendance = new AttendanceService({
    repository,
    sessions: {
      validateToken: async (id) => sessions[id],
      getSession: async (id) => sessions[id],
      confirmSecondCheck: async (_id, studentId) => confirmed.push(studentId),
    },
    validator: new ScanValidator([new EnrollmentRule(repository), new BanRule(bans), registersPhone]),
    challenges: new ScanChallengeStore(),
    visits: new VisitService({ repository, policy: new SameWeekVisitPolicy() }),
    bans,
    events: { publish: (_topic, type, data) => events.push({ type, ...data }) },
    now: () => clock.now,
  });
  attendance.addAbsencesRecordedListener({ onAbsencesRecorded: async (e) => warned.push(...e.studentIds) });

  const sent = [];
  const log = [];
  const service = new BanService({
    bans,
    notifications: { notify: notify ?? (async (ids, message) => sent.push({ ids, ...message })) },
    audit: { record: async (entry) => log.push(entry) },
  });
  return { service, attendance, sessions, records, attempts, phones, events, warned, confirmed, sent, log, rows, clock };
}

test('a banned student is refused with who and why, registers no phone, and the professor sees it at once', async () => {
  const { service, attendance, records, attempts, phones, events } = setup();
  await service.ban(PROF, 'k1', 's1', '  Pengon mësimin ');
  await assert.rejects(attendance.scan('mine', 's1'), (err) => {
    assert.equal(err.reason, 'BANNED');
    assert.match(err.message, /Dr\. Arta Krasniqi.*Pengon mësimin$/);
    return true;
  });
  assert.deepEqual([records, phones], [[], []]);
  assert.deepEqual([attempts[0].reason, attempts[0].flagged, attempts[0].sessionId], ['BANNED', true, 'mine']);
  assert.deepEqual(events, [{ type: 'flagged', studentId: 's1', reason: 'BANNED' }]);
});

test('the ban is only for that professor\'s sessions, and scanning works again after it is lifted', async () => {
  const { service, attendance } = setup();
  await service.ban(PROF, 'k1', 's1', 'Pengon');
  assert.equal((await attendance.scan('theirs', 's1')).status, 'PRESENT');
  await service.lift(PROF, { courseId: 'k1', professorId: 'p1', studentId: 's1' });
  assert.equal((await attendance.scan('mine', 's1')).status, 'PRESENT');
});

test('a student banned after being marked: the record stays, but no exit scan and no second check', async () => {
  for (const options of [{ security: { checkOut: true } }, { secondCheck: true }]) {
    const { service, attendance, records, confirmed, clock } = setup(options);
    await attendance.scan('mine', 's1');
    confirmed.length = 0;
    await service.ban(PROF, 'k1', 's1', 'Pengon');
    clock.now = new Date(START.getTime() + 5 * 60_000);
    await assert.rejects(attendance.scan('mine', 's1'), { reason: 'BANNED' });
    assert.deepEqual([records[0].status, records[0].leftAt, confirmed], ['PRESENT', undefined, []]);
  }
});

test('a session missed because of the ban is a normal absence without a limit warning', async () => {
  const { service, attendance, sessions, records, warned } = setup();
  await service.ban(PROF, 'k1', 's1', 'Pengon');
  sessions.mine.status = 'CLOSED';
  await attendance.onSessionClosed('mine');
  assert.deepEqual(records.map((r) => `${r.studentId}:${r.status}`), ['s1:ABSENT', 's2:ABSENT']);
  assert.deepEqual(warned, ['s2']);
  sessions.theirs.status = 'CLOSED';
  await attendance.onSessionClosed('theirs');
  assert.deepEqual(warned, ['s2', 's1', 's2'], 'the other professor did not ban s1');
});

test('ban: needs a reason of 3–300 characters, the professor\'s own course and an enrolled student, once', async () => {
  const { service, rows } = setup();
  for (const reason of ['', '  ab ', 'x'.repeat(301), null]) {
    await assert.rejects(service.ban(PROF, 'k1', 's1', reason), InvalidInputError);
  }
  await assert.rejects(service.ban({ id: 'p9', role: 'PROFESSOR' }, 'k1', 's1', 'Pengon'), ForbiddenError);
  await assert.rejects(service.ban(PROF, 'k1', 'stranger', 'Pengon'), InvalidStateError);
  assert.equal(rows.length, 0);
  await service.ban(PROF, 'k1', 's1', 'Pengon');
  await assert.rejects(service.ban(PROF, 'k1', 's1', 'Përsëri'), InvalidStateError);
});

test('lift: the professor who banned or an admin, nobody else; both changes are told and audited', async () => {
  const { service, sent, log } = setup();
  const key = { courseId: 'k1', professorId: 'p1', studentId: 's1' };
  await service.ban(PROF, 'k1', 's1', 'Pengon');
  await assert.rejects(service.lift(OTHER_PROF, key), ForbiddenError);
  await service.lift(ADMIN, key);
  await assert.rejects(service.lift(ADMIN, key), NotFoundError);
  assert.deepEqual(sent.map((m) => [m.ids, m.type]), [[['s1'], 'BANNED'], [['s1'], 'BAN_LIFTED']]);
  assert.match(sent[0].body, /Pengon/);
  assert.deepEqual(log.map((e) => [e.action, e.actorId, e.entityId]), [['attendance.ban', 'p1', 's1'], ['attendance.ban_lift', 'a1', 's1']]);
});

test('the lists name an assistant as one, and a failing notification does not undo the ban', async () => {
  const { service } = setup({ notify: async () => { throw new Error('mail'); } });
  const { error } = console;
  console.error = () => {};
  try {
    await service.ban(OTHER_PROF, 'k1', 's1', 'Pengon');
  } finally {
    console.error = error;
  }
  assert.deepEqual((await service.listOfStudent('s1')).map((b) => b.professor), ['Blin Hoti (asistent)']);
  assert.deepEqual([(await service.listOwn('k1', 'p2')).length, (await service.listOwn('k1', 'p1')).length], [1, 0]);
});

test('a student behind on payment is marked present; only the separate question tells it', async () => {
  const { attendance, attempts } = setup();
  const record = await attendance.scan('mine', 's2');
  assert.equal(record.status, 'PRESENT');
  assert.equal(await attendance.isPaymentOverdue('s2'), true);
  assert.equal(await attendance.isPaymentOverdue('s1'), false);
  assert.doesNotMatch(JSON.stringify([record, attempts]), /payment/i);
});
