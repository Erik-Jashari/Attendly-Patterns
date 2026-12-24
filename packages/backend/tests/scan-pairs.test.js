import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PairDetector } from '../src/business/reports/PairDetector.js';
import { ReportsService } from '../src/business/reports/ReportsService.js';
import { CourseTeaching } from '../src/business/sessions/CourseTeaching.js';

const START = new Date('2026-12-01T09:00:00Z').getTime();
const detector = new PairDetector();

/** One session: { studentId: seconds after the start }. */
const session = (times) =>
  Object.entries(times).map(([studentId, seconds]) => ({ studentId, scannedAt: new Date(START + seconds * 1000) }));
const repeat = (n, make) => Array.from({ length: n }, (_, i) => make(i));

/** A repeatable random number generator, so a failing test fails every time. */
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** `students` scanning at random moments of a two-minute rush; `helper` scans 3 s after `cheater`. */
function realClasses(sessions, students, { helped = false, seed = 1 } = {}) {
  const random = seeded(seed);
  return repeat(sessions, () => {
    const times = Object.fromEntries(repeat(students, (i) => [`s${i}`, random() * 120]));
    if (helped) times.helper = (times.cheater = random() * 120) + 3;
    return session(times);
  });
}

test('PairDetector: two students together in every session are found, the third is not', () => {
  const pairs = detector.detect(repeat(5, () => session({ b: 5, a: 0, c: 60 })));
  assert.deepEqual(pairs, [{ studentIds: ['a', 'b'], together: 5, shared: 5 }]);
});

test('PairDetector: 10 seconds is still together, more is not', () => {
  assert.equal(detector.detect(repeat(6, () => session({ a: 0, b: 10, c: 60 }))).length, 1);
  assert.equal(detector.detect(repeat(6, () => session({ a: 0, b: 10.001, c: 60 }))).length, 0);
});

test('PairDetector: fewer than five shared sessions prove nothing', () => {
  assert.deepEqual(detector.detect(repeat(4, () => session({ a: 0, b: 1, c: 60, d: 90 }))), []);
});

test('PairDetector: together only now and then is not reported', () => {
  assert.deepEqual(detector.detect(repeat(10, (i) => session({ a: 0, b: i < 7 ? 1 : 40, c: 80, d: 110 }))), []);
});

test('PairDetector: when the whole class scans at once, being together means nothing', () => {
  assert.deepEqual(detector.detect(repeat(12, () => session({ a: 0, b: 1, c: 2, d: 3 }))), []);
  assert.deepEqual(detector.detect(repeat(12, () => session({ a: 0, b: 1 }))), []); // nobody to compare with
});

test('PairDetector: in a busy class of 40 only the helped pair is found', () => {
  assert.deepEqual(detector.detect(realClasses(10, 40, { helped: true })), [
    { studentIds: ['cheater', 'helper'], together: 10, shared: 10 },
  ]);
});

test('PairDetector: honest busy classes stay clean (20 random courses)', () => {
  const found = repeat(20, (i) => detector.detect(realClasses(10, 40, { seed: i + 1 })).length);
  assert.equal(found.reduce((a, b) => a + b, 0), 0);
});

test('PairDetector: no sessions, or sessions with one scan, give no pairs', () => {
  assert.deepEqual(detector.detect([]), []);
  assert.deepEqual(detector.detect(repeat(6, () => session({ a: 0 }))), []);
});

// ---------- ReportsService ----------

function setupReports({ change = () => {} } = {}) {
  const students = ['s1', 's2', 's3'].map((id, i) => ({ id, studentNumber: `00${i + 1}`, firstName: 'Studenti', lastName: `${i + 1}` }));
  const sessions = new Map(repeat(5, (i) => [`c${i}`, { id: `c${i}`, courseId: 'k1', status: 'CLOSED' }]));
  const records = [...sessions.keys()].flatMap((sessionId) =>
    session({ s1: 0, s2: 4, s3: 70 }).map((scan) => ({ ...scan, sessionId, method: 'QR', status: 'PRESENT' })));
  change({ records, sessions, students });
  return new ReportsService({
    repository: {
      async findCourse(id) { return id === 'k1' ? { id } : null; },
      async teachesCourse(professorId) { return professorId === 'p1'; },
      async findActiveStudents() { return students; },
    },
    attendance: { async getRecords() { return records; } },
    sessions: {
      async getSession(id) { return sessions.get(id); },
      async getTeaching() { return new CourseTeaching({ professorIds: ['p1'], lessons: [], sessions: [] }); },
    },
  });
}

test('getScanPairs: the pair with names and numbers', async () => {
  assert.deepEqual(await setupReports().getScanPairs('k1', 'p1'), {
    courseId: 'k1',
    pairs: [{
      students: [
        { studentId: 's1', studentNumber: '001', fullName: 'Studenti 1' },
        { studentId: 's2', studentNumber: '002', fullName: 'Studenti 2' },
      ],
      together: 5,
      shared: 5,
    }],
  });
});

test('getScanPairs: marks by hand, rejected scans, open sessions and dropped students do not count', async () => {
  const changes = [
    ({ records }) => { records[0].method = 'MANUAL'; },
    ({ records }) => { records[0].status = 'ABSENT'; },
    ({ sessions }) => { sessions.get('c0').status = 'OPEN'; },
    ({ students }) => { students.shift(); },
  ];
  for (const change of changes) assert.deepEqual((await setupReports({ change }).getScanPairs('k1', 'p1')).pairs, []);
});

test('getScanPairs: only for the professor of the course', async () => {
  await assert.rejects(setupReports().getScanPairs('k1', 'p2'), { name: 'ForbiddenError' });
  await assert.rejects(setupReports().getScanPairs('none', 'p1'), { name: 'NotFoundError' });
});
