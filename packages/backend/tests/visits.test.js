import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AttendanceService } from '../src/business/attendance/AttendanceService.js';
import { EnrollmentRule } from '../src/business/attendance/EnrollmentRule.js';
import { GeofenceRule } from '../src/business/attendance/GeofenceRule.js';
import { RiskSignal } from '../src/business/attendance/RiskSignal.js';
import { SameWeekVisitPolicy } from '../src/business/attendance/SameWeekVisitPolicy.js';
import { ScanChallengeStore } from '../src/business/attendance/ScanChallengeStore.js';
import { ScanValidator } from '../src/business/attendance/ScanValidator.js';
import { VisitService } from '../src/business/attendance/VisitService.js';

// Following a lecture with another group (docs/attendly-locations-groups-prompt.md).
// One course "dss" with groups in two cities, its exercises "dss-u", and one professor per group.

const DUKAGJINI = { id: 'l1', name: 'UBT Dukagjini', latitude: 42.6534839, longitude: 21.1466426, radiusMeters: 60 };
const FERIZAJ = { id: 'l2', name: 'UBT Ferizaj', latitude: 42.367932, longitude: 21.155486, radiusMeters: 60 };
const at = ({ latitude, longitude }) => ({ latitude, longitude, accuracy: 10 });
const HOME = { ana: 'G1a', ben: 'G1a', gent: 'G6a', dea: 'G2a', fis: 'GFE', rita: 'G9' }; // rita repeats the course
const PROFESSOR = { G1a: 'p1', G2a: 'p1', G6a: 'p2', GFE: 'p3' };
const actor = (id) => ({ id });
/** A day of January 2027; the 4th and the 11th are Mondays. */
const january = (day) => new Date(Date.UTC(2027, 0, day));

function setup({ review = false } = {}) {
  const sessions = new Map();
  const records = [];
  const events = [];
  const absences = [];
  const enrolled = { dss: Object.keys(HOME), 'dss-u': ['ana', 'ben', 'gent'] };

  const repository = {
    async findHomeGroup(studentId) { return HOME[studentId] ? { id: HOME[studentId], name: HOME[studentId] } : null; },
    async isEnrolled(studentId, courseId) { return enrolled[courseId].includes(studentId); },
    async requiresLocation() { return true; },
    async findById(id) { return records.find((r) => r.id === id) ?? null; },
    async create(data) {
      if (records.some((r) => r.sessionId === data.sessionId && r.studentId === data.studentId)) return null;
      const record = { id: `r${records.length + 1}`, coveredById: null, reviewStatus: null, riskReasons: [], ...data };
      records.push(record);
      return { ...record };
    },
    async createAbsentForMissing(sessionId, courseId, groupIds) {
      const created = [];
      for (const studentId of enrolled[courseId]) {
        if (groupIds.length > 0 && !groupIds.includes(HOME[studentId])) continue;
        const absent = { sessionId, studentId, homeGroupId: HOME[studentId], status: 'ABSENT', method: 'SYSTEM' };
        if (await this.create(absent)) created.push(studentId);
      }
      return created;
    },
    async findWithSessions({ courseId, studentIds, from, to }) {
      return records
        .map((r) => {
          const { courseId, date, startTime, status, groups } = sessions.get(r.sessionId);
          return { ...r, session: { courseId, date, startTime, status, groupIds: groups.map((g) => g.id) } };
        })
        .filter(({ studentId, session }) =>
          (!courseId || session.courseId === courseId) && (!studentIds || studentIds.includes(studentId)) &&
          (!from || session.date >= from) && (!to || session.date <= to));
    },
    async setCoveredBy({ id, status, coveredById }, visitId) {
      const record = records.find((r) => r.id === id && r.status === status && r.coveredById === coveredById);
      if (!record || (visitId && records.some((r) => r.coveredById === visitId))) return false; // unique
      Object.assign(record, { status: visitId ? 'COVERED' : 'ABSENT', coveredById: visitId });
      return true;
    },
    async updateManual(id, from, data) {
      const record = records.find((r) => r.id === id && r.status === from);
      return record ? { ...Object.assign(record, data, { coveredById: null }) } : null;
    },
    async settleReview(id, data) {
      const record = records.find((r) => r.id === id && r.reviewStatus === 'PENDING');
      return record ? { ...Object.assign(record, data) } : null;
    },
    async changeStatus(id, from, to) {
      const record = records.find((r) => r.id === id && r.status === from);
      if (record) record.status = to;
      return Boolean(record);
    },
    async findRoster(sessionId, courseId) {
      return enrolled[courseId].map((studentId) => ({
        student: { id: studentId },
        group: { id: HOME[studentId], name: HOME[studentId] },
        record: records.find((r) => r.sessionId === sessionId && r.studentId === studentId) ?? null,
      }));
    },
    async findUsualProfessors(courseId, groupIds) { return new Map(groupIds.map((id) => [id, `Prof. ${PROFESSOR[id]}`])); },
    async logAttempt() {},
  };

  const clock = { now: null };
  const waitsForReview = { check: async () => (review ? new RiskSignal(40, 'NEW_DEVICE_X') : RiskSignal.NONE) };
  const service = new AttendanceService({
    repository,
    sessions: {
      async validateToken(id) { return sessions.get(id); },
      async getSession(id) { return sessions.get(id); },
    },
    validator: new ScanValidator([new EnrollmentRule(repository), new GeofenceRule(repository), waitsForReview]),
    challenges: new ScanChallengeStore(),
    visits: new VisitService({ repository, policy: new SameWeekVisitPolicy() }),
    events: { publish: (topic, type, data) => events.push({ topic, ...data }) },
    now: () => clock.now,
  });
  service.addAbsencesRecordedListener({ onAbsencesRecorded: async (e) => absences.push(`${e.sessionId}: ${e.studentIds}`) });

  /** Opens a session on a day of January 2027 for these groups. */
  const open = (id, day, groupNames, { courseId = 'dss', location = DUKAGJINI } = {}) => {
    const startTime = new Date(january(day).getTime() + 10 * 3_600_000);
    clock.now = startTime;
    sessions.set(id, {
      id, courseId, professorId: PROFESSOR[groupNames[0]] ?? 'p1', status: 'OPEN', date: january(day), startTime, location,
      lateAfterMinutes: 15, groups: groupNames.map((name) => ({ id: name, name, direction: null })),
      isScanWindowOpen: () => true, isSecondCheckRunning: () => false,
    });
  };
  const close = async (id) => {
    sessions.get(id).status = 'CLOSED';
    await service.onSessionClosed(id);
  };
  const scan = (id, studentId, location = DUKAGJINI) => service.scan(id, studentId, { location: at(location) });
  const record = (id, studentId) => records.find((r) => r.sessionId === id && r.studentId === studentId);
  const status = (id, studentId) => record(id, studentId)?.status ?? null;
  /** Monday's lecture of G1a is over and `ana` was not there. */
  const missMonday = async () => {
    open('mon', 4, ['G1a']);
    await scan('mon', 'ben');
    await close('mon');
  };
  /** What counts for the student, as "session:status". */
  const counted = async (studentId) => (await service.getStudentRecords(studentId)).map((r) => `${r.sessionId}:${r.status}`).sort();
  return { service, records, events, absences, open, close, scan, record, status, missMonday, counted };
}

// ---------- who is absent when a session closes ----------

test('closing G1a\'s session marks nobody of G6a absent, nor a student whose group does not take the course', async () => {
  const { records, missMonday, absences } = setup();
  await missMonday();
  assert.deepEqual(records.map((r) => `${r.studentId}:${r.status}`), ['ben:PRESENT', 'ana:ABSENT']);
  assert.ok(records.every((r) => r.homeGroupId === 'G1a'));
  assert.deepEqual(absences, ['mon: ana']);
});

test('a session without groups is still for everybody in the course, and nobody is a visitor', async () => {
  const { open, close, scan, records } = setup();
  open('all', 4, []);
  assert.equal((await scan('all', 'gent')).visit, undefined);
  await close('all');
  assert.equal(records.filter((r) => r.status === 'ABSENT').length, 5);
});

// ---------- visits ----------

test('visit after the missed session: the absence is replaced, and the student is told', async () => {
  const { missMonday, open, scan, status, record, events } = setup();
  await missMonday();
  open('thu', 7, ['G6a']);
  const visit = await scan('thu', 'ana');
  assert.equal(visit.status, 'PRESENT');
  assert.deepEqual(visit.visit, { groups: ['G6a'], homeGroup: 'G1a' });
  assert.equal(status('mon', 'ana'), 'COVERED');
  assert.equal(record('mon', 'ana').coveredById, visit.id);
  assert.ok(events.some((e) => e.topic.includes('mon') && e.studentId === 'ana' && e.status === 'COVERED'), 'the other page is told');
});

test('visit before the own session: closing it creates no absence and warns nobody', async () => {
  const { open, close, scan, status, absences } = setup();
  open('mon', 4, ['G6a']);
  await scan('mon', 'ana');
  await scan('mon', 'gent');
  await close('mon');
  open('thu', 7, ['G1a']);
  await close('thu');
  assert.deepEqual([status('thu', 'ana'), status('thu', 'ben')], ['COVERED', 'ABSENT']);
  assert.deepEqual(absences, ['thu: ben']);
});

test('a visit in another week is saved, but the absence stays (Sunday counts, the next Monday does not)', async () => {
  const sunday = setup();
  await sunday.missMonday();
  sunday.open('sun', 10, ['G6a']);
  await sunday.scan('sun', 'ana');
  assert.equal(sunday.status('mon', 'ana'), 'COVERED');

  const { missMonday, open, scan, status } = setup();
  await missMonday();
  open('next', 11, ['G6a']);
  assert.equal((await scan('next', 'ana')).status, 'PRESENT');
  assert.equal(status('mon', 'ana'), 'ABSENT');
});

test('visiting the lecture does not replace the missed exercise', async () => {
  const { missMonday, open, close, scan, status } = setup();
  await missMonday();
  open('ex', 5, ['G1a'], { courseId: 'dss-u' });
  await close('ex');
  open('thu', 7, ['G6a']);
  await scan('thu', 'ana');
  assert.deepEqual([status('mon', 'ana'), status('ex', 'ana')], ['COVERED', 'ABSENT']);
});

test('a Ferizaj student may scan in Dukagjini, and the location check uses Dukagjini', async () => {
  const { open, scan } = setup();
  open('tue', 5, ['G1a', 'G2a']);
  await assert.rejects(scan('tue', 'fis', FERIZAJ), { reason: 'OUT_OF_RANGE' });
  assert.equal((await scan('tue', 'fis')).status, 'PRESENT');
});

test('a student who is not enrolled in the course is still refused', async () => {
  const { open, scan } = setup();
  open('ex', 5, ['G1a'], { courseId: 'dss-u' });
  await assert.rejects(scan('ex', 'dea'), { reason: 'NOT_ENROLLED' });
});

test('one visit replaces one session, the earlier one; a second visit replaces the other', async () => {
  const { missMonday, open, close, scan, status } = setup();
  await missMonday();
  open('tue', 5, ['G1a']);
  await close('tue');
  open('thu', 7, ['G6a']);
  await scan('thu', 'ana');
  assert.deepEqual([status('mon', 'ana'), status('tue', 'ana')], ['COVERED', 'ABSENT']);
  open('fri', 8, ['GFE']);
  await scan('fri', 'ana');
  assert.deepEqual([status('mon', 'ana'), status('tue', 'ana')], ['COVERED', 'COVERED']);
});

test('an excused absence stays excused', async () => {
  const { service, missMonday, open, scan, record } = setup();
  await missMonday();
  await service.markExcused(record('mon', 'ana').id);
  open('thu', 7, ['G6a']);
  await scan('thu', 'ana');
  assert.equal(record('mon', 'ana').status, 'EXCUSED');
});

// ---------- the visit is undone ----------

test('rejected in review: the visit counts until then, afterwards the absence comes back, once', async () => {
  const { service, missMonday, open, scan, status, absences, counted, events } = setup({ review: true });
  await missMonday();
  open('thu', 7, ['G6a']);
  const visit = await scan('thu', 'ana');
  assert.equal(visit.reviewStatus, 'PENDING');
  assert.equal(status('mon', 'ana'), 'COVERED');

  await service.reviewRecord(visit.id, 'REJECTED', 'nuk ishte në sallë', actor('p2'));
  assert.deepEqual([status('mon', 'ana'), status('thu', 'ana')], ['ABSENT', 'ABSENT']);
  assert.deepEqual(absences, ['mon: ana', 'mon: ana'], 'the limit warning is about the own session, not the visited one');
  assert.deepEqual(await counted('ana'), ['mon:ABSENT'], 'one absence, not two');
  assert.ok(events.some((e) => e.topic.includes('mon') && e.status === 'ABSENT'));
});

test('changed to absent by hand: the absence comes back, or another visit takes its place', async () => {
  const { service, missMonday, open, scan, status, record } = setup();
  await missMonday();
  open('thu', 7, ['G6a']);
  const first = await scan('thu', 'ana');
  await service.changeStatus(first.id, 'ABSENT', 'u largua menjëherë', actor('p2'));
  assert.equal(status('mon', 'ana'), 'ABSENT');
  await service.changeStatus(first.id, 'PRESENT', 'gabim, ishte aty', actor('p2'));
  assert.equal(status('mon', 'ana'), 'COVERED');

  open('fri', 8, ['GFE']);
  const second = await scan('fri', 'ana');
  await service.changeStatus(first.id, 'ABSENT', 'u largua menjëherë', actor('p2'));
  assert.deepEqual([status('mon', 'ana'), record('mon', 'ana').coveredById], ['COVERED', second.id]);
});

test('a replaced session: the professor may mark the student present there, but not absent', async () => {
  const { service, missMonday, open, scan, record } = setup();
  await missMonday();
  open('thu', 7, ['G6a']);
  await scan('thu', 'ana');
  const { id } = record('mon', 'ana');
  await assert.rejects(service.changeStatus(id, 'ABSENT', 'nuk ishte këtu', actor('p1')), { name: 'InvalidStateError' });
  const updated = await service.changeStatus(id, 'PRESENT', 'ishte, skanimi dështoi', actor('p1'));
  assert.deepEqual([updated.status, updated.coveredById], ['PRESENT', null]);
});

test('absent by hand in the own session after a visit: replaced at once, no warning', async () => {
  const { service, open, scan, absences } = setup();
  open('mon', 4, ['G6a']);
  await scan('mon', 'ana');
  open('thu', 7, ['G1a']);
  const record = await service.markManually('thu', 'ana', 'ABSENT', 'nuk është në sallë', actor('p1'));
  assert.equal(record.status, 'COVERED');
  assert.deepEqual(absences, []);
});

test('by hand, a student of another group can be marked present (a visit) but not absent', async () => {
  const { service, missMonday, open, status } = setup();
  await missMonday();
  open('thu', 7, ['G6a']);
  await assert.rejects(service.markManually('thu', 'ana', 'ABSENT', 'nuk ishte', actor('p2')), { name: 'InvalidStateError' });
  await service.markManually('thu', 'ana', 'PRESENT', 'telefoni pa bateri', actor('p2'));
  assert.equal(status('mon', 'ana'), 'COVERED');
});

// ---------- what counts ----------

test('attending both sessions counts once; every record is still there on request', async () => {
  const { service, open, close, scan, counted } = setup();
  open('mon', 4, ['G6a']);
  await scan('mon', 'ana');
  await close('mon');
  assert.deepEqual(await counted('ana'), ['mon:PRESENT'], 'no own session yet: the visit counts');
  open('thu', 7, ['G1a']);
  await scan('thu', 'ana');
  await close('thu');
  assert.deepEqual(await counted('ana'), ['thu:PRESENT']);
  const ofAna = (list) => list.filter((r) => r.studentId === 'ana').length;
  assert.equal(ofAna(await service.getRecords('dss', january(1), january(31))), 1);
  const all = await service.getRecords('dss', january(1), january(31), { all: true });
  assert.equal(ofAna(all), 2);
  assert.ok(all.every((r) => !('session' in r)));
});

test('a visit that replaces a session counts next to it; repeating students keep their scans', async () => {
  const { missMonday, open, close, scan, counted } = setup();
  await missMonday();
  open('thu', 7, ['G6a']);
  await scan('thu', 'ana');
  await scan('thu', 'rita');
  await close('thu');
  assert.deepEqual(await counted('ana'), ['mon:COVERED', 'thu:PRESENT']);
  assert.deepEqual(await counted('rita'), ['thu:PRESENT']);
});

// ---------- the professor's list ----------

test('two groups of different directions in one lesson: their students are no guests, others are', async () => {
  const { service, open, scan } = setup();
  open('tue', 5, ['G1a', 'G2a']);
  for (const student of ['ana', 'dea', 'gent']) await scan('tue', student);
  const roster = await service.getSessionRoster('tue', 'p1');
  const row = (id) => roster.find((r) => r.student.id === id);
  assert.deepEqual([row('ana').guest, row('dea').guest, row('ben').guest], [false, false, false]);
  assert.deepEqual([row('gent').guest, row('gent').group.name, row('gent').usualProfessor], [true, 'G6a', 'Prof. p2']);
  assert.equal(row('ana').usualProfessor, null);
});

test('the list of a session without groups has no groups and no guests', async () => {
  const { service, open } = setup();
  open('all', 4, []);
  const roster = await service.getSessionRoster('all', 'p1');
  assert.ok(roster.every((r) => r.group === null && r.guest === false));
});
