import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { AttendanceService } from '../src/business/attendance/AttendanceService.js';
import { SameWeekVisitPolicy } from '../src/business/attendance/SameWeekVisitPolicy.js';
import { VisitService } from '../src/business/attendance/VisitService.js';
import { ScanValidator } from '../src/business/attendance/ScanValidator.js';
import { ClassSession } from '../src/business/sessions/ClassSession.js';
import { InvalidTokenError } from '../src/business/sessions/InvalidTokenError.js';
import { ISessionsService } from '../src/business/sessions/ISessionsService.js';
import { QrToken } from '../src/business/sessions/QrToken.js';
import { QrTokenFactory } from '../src/business/sessions/QrTokenFactory.js';
import { SecurityPolicyFactory } from '../src/business/sessions/SecurityPolicyFactory.js';
import { LessonMovedListener } from '../src/business/sessions/LessonMovedListener.js';
import { SessionCancelledListener } from '../src/business/sessions/SessionCancelledListener.js';
import { SessionClosedListener } from '../src/business/sessions/SessionClosedListener.js';
import { SessionScheduler } from '../src/business/sessions/SessionScheduler.js';
import { SessionsService } from '../src/business/sessions/SessionsService.js';
import { SessionStatus } from '../src/business/sessions/SessionStatus.js';
import { TimetableSessionFactory } from '../src/business/sessions/TimetableSessionFactory.js';
import { DomainError } from '../src/common/errors/domain-errors.js';

const START = new Date('2026-12-10T09:00:00Z');
const END = new Date('2026-12-10T10:30:00Z');
const T0 = new Date('2026-12-10T09:05:00Z');
const secondsAfter = (date, s) => new Date(date.getTime() + s * 1000);

function makeSession(overrides = {}) {
  return new ClassSession({
    id: 's1',
    courseId: 'k1',
    professorId: 'p1',
    date: new Date('2026-12-10'),
    startTime: START,
    endTime: END,
    roomId: 'r1',
    status: SessionStatus.SCHEDULED,
    ...overrides,
  });
}

const SECRET = 'test-signing-secret-0123456789';

const makeToken = () =>
  new QrToken({ id: 't1', sessionId: 's1', value: 'abc', createdAt: T0, lifetime: 30 });

// ---------- ClassSession ----------

test('ClassSession: only OPEN is open', () => {
  assert.equal(makeSession().isOpen(), false);
  assert.equal(makeSession({ status: SessionStatus.OPEN }).isOpen(), true);
  assert.equal(makeSession({ status: SessionStatus.CLOSED }).isOpen(), false);
});

test('ClassSession: isConductedBy checks the professor', () => {
  assert.equal(makeSession().isConductedBy('p1'), true);
  assert.equal(makeSession().isConductedBy('p2'), false);
});

test('ClassSession: hasEnded only after endTime', () => {
  const session = makeSession();
  assert.equal(session.endsAt(), END);
  assert.equal(session.hasEnded(END), false);
  assert.equal(session.hasEnded(secondsAfter(END, 1)), true);
});

test('ClassSession.fromRecord ignores extra fields and is immutable', () => {
  const session = ClassSession.fromRecord({ ...makeSession(), tokens: [] });
  assert.equal(session.tokens, undefined);
  assert.equal(session.startTime, START); // attendance needs startTime as a Date
  assert.throws(() => {
    session.status = SessionStatus.CLOSED;
  }, TypeError);
});

test('ClassSession.fromRecord keeps the course code and name only if the record has them', () => {
  const withCourse = ClassSession.fromRecord({
    ...makeSession(),
    course: { code: 'DSS101', name: 'Dizajni i Sistemit të Softuerit' },
  });
  assert.equal(withCourse.courseCode, 'DSS101');
  assert.equal(withCourse.courseName, 'Dizajni i Sistemit të Softuerit');
  assert.equal(withCourse.course, undefined);

  const withoutCourse = ClassSession.fromRecord({ ...makeSession() });
  assert.equal(withoutCourse.courseCode, null);
  assert.equal(withoutCourse.courseName, null);
});

// ---------- QrToken ----------

test('QrToken: expires 30 s after createdAt', () => {
  assert.deepEqual(makeToken().expiresAt(), secondsAfter(T0, 30));
});

test('QrToken: without grace, valid up to exactly 30 s', () => {
  const token = makeToken();
  assert.equal(token.isValidAt(secondsAfter(T0, 30), 0), true);
  assert.equal(token.isValidAt(secondsAfter(T0, 30.001), 0), false);
});

test('QrToken: with 5 s grace, valid up to exactly 35 s', () => {
  const token = makeToken();
  assert.equal(token.isValidAt(secondsAfter(T0, 35), 5), true);
  assert.equal(token.isValidAt(secondsAfter(T0, 35.001), 5), false);
});

test('QrToken: negative grace is rejected', () => {
  assert.throws(() => makeToken().isValidAt(T0, -1), RangeError);
});

// ---------- InvalidTokenError ----------

test('InvalidTokenError is a DomainError that attendance recognises by name', () => {
  const err = new InvalidTokenError();
  assert.ok(err instanceof DomainError);
  assert.equal(err.name, 'InvalidTokenError');
  assert.equal(err.code, 'INVALID_TOKEN');
});

// ---------- QrTokenFactory ----------

test('QrTokenFactory: new unsaved token with createdAt = now and lifetime 30', () => {
  const token = new QrTokenFactory(SECRET, () => T0).create('s1');
  assert.ok(token instanceof QrToken);
  assert.equal(token.id, undefined);
  assert.equal(token.sessionId, 's1');
  assert.equal(token.createdAt, T0);
  assert.equal(token.lifetime, 30);
});

test('QrTokenFactory: signed values <128 random bits>.<128-bit HMAC>, all different', () => {
  const factory = new QrTokenFactory(SECRET);
  const values = Array.from({ length: 1000 }, () => factory.create('s1').value);
  for (const value of values) assert.match(value, /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/);
  assert.equal(new Set(values).size, values.length);
});

test('QrTokenFactory: a session id is required', () => {
  assert.throws(() => new QrTokenFactory(SECRET).create(''), { name: 'InvalidInputError' });
});

// ---------- interfaces ----------

test('interfaces: every operation throws Not implemented', () => {
  const operations = [
    'openSession',
    'closeSession',
    'getCurrentToken',
    'validateToken',
    'getSession',
    'getSessionsForProfessor',
    'addSessionClosedListener',
    'cancelSession',
    'extendSession',
    'listSessions',
    'createSession',
    'listTimetable',
    'saveTimetableSlot',
    'deleteTimetableSlot',
    'moveTimetableSlot',
    'checkSemesterCalendar',
    'updateSemesterSessions',
    'addSessionCancelledListener',
    'addLessonMovedListener',
    'getOwnSession',
    'startSecondCheck',
    'getSecondCheck',
    'confirmSecondCheck',
    'getCourseSecurities',
    'saveCourseSecurity',
    'getTeaching',
  ];
  const service = new ISessionsService();
  for (const op of operations) assert.throws(() => service[op](), /Not implemented/);
  assert.throws(() => new SessionClosedListener().onSessionClosed('s1'), /Not implemented/);
  assert.throws(() => new SessionCancelledListener().onSessionCancelled(makeSession()), /Not implemented/);
  assert.throws(() => new LessonMovedListener().onLessonMoved({}), /Not implemented/);
});

// ---------- SessionsService ----------

/** Group ids as the records have them; the name of 'g1' is 'G1'. */
const asGroups = (ids = []) => ids.map((id) => ({ group: { id, name: id.toUpperCase() } }));

/** In-memory SessionsRepository: same methods, returns plain records like Prisma. */
class FakeSessionsRepository {
  sessions = new Map();
  tokens = [];

  addSession(overrides = {}) {
    const row = { ...makeSession(), tokens: undefined, ...overrides };
    this.sessions.set(row.id, row);
    return row;
  }

  async findById(id) {
    return this.sessions.get(id) ?? null;
  }
  async findByProfessorAndDate(professorId, date) {
    return [...this.sessions.values()]
      .filter((s) => s.professorId === professorId && s.date.getTime() === date.getTime())
      .sort((a, b) => a.startTime - b.startTime);
  }
  /** Home group of each student of every course. */
  students = ['g1', 'g1', 'g2', 'g3', null];
  async countStudents(_courseId, groupIds) {
    return this.students.filter((groupId) => groupIds.length === 0 || groupIds.includes(groupId)).length;
  }
  async findOpen() {
    return [...this.sessions.values()].filter((s) => s.status === SessionStatus.OPEN);
  }
  async updateStatusIf(id, from, to, extra = {}) {
    // Check and change without await in between, like the single UPDATE in the database.
    const row = this.sessions.get(id);
    if (row?.status !== from) return false;
    this.sessions.set(id, { ...row, ...extra, status: to });
    return true;
  }
  async updateIf(id, status, data) {
    const row = this.sessions.get(id);
    if (row?.status !== status) return false;
    this.sessions.set(id, { ...row, ...data });
    return true;
  }
  async findBetween({ courseId, from, to }) {
    return [...this.sessions.values()]
      .filter((s) => s.date >= from && s.date <= to && (!courseId || s.courseId === courseId))
      .sort((a, b) => a.startTime - b.startTime)
      .map((s) => ({ ...s, timetableSlot: this.slots.has(s.timetableSlotId) ? this.#withNames(this.slots.get(s.timetableSlotId)) : null }));
  }
  async createSession({ groupIds = [], ...data }) {
    const row = { id: `new${this.sessions.size + 1}`, status: SessionStatus.SCHEDULED, ...data, groups: asGroups(groupIds) };
    this.sessions.set(row.id, row);
    return row;
  }
  async findActiveOnDate(date) {
    return this.findActiveBetween(date, date);
  }
  async findActiveBetween(from, to) {
    return [...this.sessions.values()]
      .filter((s) => s.date >= from && s.date <= to && ['SCHEDULED', 'OPEN'].includes(s.status))
      .map((s) => ({ ...s, course: this.courses.get(s.courseId), room: this.rooms.get(s.roomId) }));
  }
  async addSessionGroups(id, groupIds) {
    const row = this.sessions.get(id);
    this.sessions.set(id, { ...row, groups: [...row.groups, ...asGroups(groupIds)] });
  }
  async findSessionsOfSlots(slotIds, from) {
    return [...this.sessions.values()].filter((s) => slotIds.includes(s.timetableSlotId) && s.originalDate >= from);
  }
  #nextSession = 1;
  async applyTimetable({ create, update, removeIds }) {
    for (const id of removeIds) this.sessions.delete(id);
    for (const { id, groupIds, ...data } of update) {
      this.sessions.set(id, { ...this.sessions.get(id), ...data, groups: asGroups(groupIds) });
    }
    let created = 0;
    for (const data of create) {
      const duplicate = [...this.sessions.values()].some(
        (s) => s.timetableSlotId === data.timetableSlotId && s.originalDate?.getTime() === data.originalDate.getTime(),
      );
      if (duplicate) continue;
      await this.createSession({ ...data, id: `auto${this.#nextSession++}` });
      created++;
    }
    return { created, changed: update.length, removed: removeIds.length };
  }
  async deleteScheduledOfSlot(slotId, fromDate) {
    let count = 0;
    for (const [id, s] of this.sessions) {
      if (s.timetableSlotId === slotId && s.status === SessionStatus.SCHEDULED && s.date >= fromDate) {
        this.sessions.delete(id);
        count++;
      }
    }
    return count;
  }

  courses = new Map();
  rooms = new Map();
  semesters = new Map();
  slots = new Map();
  async findCourse(id) {
    return this.courses.get(id) ?? null;
  }
  async findRoom(id) {
    return this.rooms.get(id) ?? null;
  }
  async findSemester(id) {
    return this.semesters.get(id) ?? null;
  }
  #withNames(slot) {
    const course = this.courses.get(slot.courseId);
    return {
      ...slot,
      course: { code: course.code, name: course.code, lateAfterMinutes: course.lateAfterMinutes, groups: course.groups },
      professor: { firstName: 'Prof', lastName: slot.professorId, title: null },
      room: { name: this.rooms.get(slot.roomId).name },
      groups: asGroups(slot.groupIds),
      moves: this.moves
        .filter((m) => m.slotId === slot.id)
        .map((m) => ({
          ...m,
          room: { name: this.rooms.get(m.roomId).name },
          _count: { sessions: [...this.sessions.values()].filter((s) => s.moveId === m.id && s.status === SessionStatus.SCHEDULED).length },
        })),
    };
  }
  moves = [];
  async createMove(data) {
    const move = { id: `move${this.moves.length + 1}`, ...data };
    this.moves.push(move);
    return move;
  }
  async endOpenMoves(slotId, week, weekBefore) {
    const isOpen = (m) => m.slotId === slotId && !m.lastWeek;
    this.moves = this.moves.filter((m) => !isOpen(m) || m.firstWeek < week).map((m) => (isOpen(m) ? { ...m, lastWeek: weekBefore } : m));
  }
  async findSlots(semesterId) {
    return [...this.slots.values()].filter((s) => s.semesterId === semesterId).map((s) => this.#withNames(s));
  }
  async findSlot(id) {
    return this.slots.has(id) ? this.#withNames(this.slots.get(id)) : null;
  }
  async findSlotsOnWeekday(semesterId, weekday) {
    return (await this.findSlots(semesterId)).filter((s) => s.weekday === weekday);
  }
  async createSlot(data) {
    const slot = { id: `slot${this.slots.size + 1}`, ...data };
    this.slots.set(slot.id, slot);
    return this.#withNames(slot);
  }
  async updateSlot(id, data) {
    this.slots.set(id, { ...this.slots.get(id), ...data });
    return this.#withNames(this.slots.get(id));
  }
  async deleteSlot(id) {
    this.slots.delete(id);
  }
  async saveToken(sessionId, value, createdAt, lifetime) {
    const row = { id: `t${this.tokens.length + 1}`, sessionId, value, createdAt, lifetime };
    this.tokens.push(row);
    return row;
  }
  async findLatestToken(sessionId) {
    const own = this.tokens.filter((t) => t.sessionId === sessionId);
    return own.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  }
  tokenLookups = 0;
  async findTokenByValue(value) {
    this.tokenLookups++;
    const token = this.tokens.find((t) => t.value === value);
    return token ? { ...token, session: this.sessions.get(token.sessionId) } : null;
  }

  // The course 'k1' with its scanning rules: Relaxed with 30 s codes unless a test changes them.
  securities = new Map([
    [
      'k1',
      {
        id: 'k1',
        code: 'DEV101',
        name: 'Lënda testuese',
        requireLocation: false,
        lateAfterMinutes: 15,
        maxAbsences: 3,
        professors: [{ id: 'p1' }],
        security: { level: 'RELAXED', overrides: { codeSeconds: 30 } }, // p1's rules
      },
    ],
  ]);
  otherSecurities = new Map(); // "course/professor" → rules of the professors other than p1
  #withRulesOf(course, professorId) {
    if (professorId === 'p1') return course;
    return { ...course, security: this.otherSecurities.get(`${course.id}/${professorId}`) ?? null };
  }
  async findCourseSecurity(courseId, professorId) {
    const course = this.securities.get(courseId);
    return course ? this.#withRulesOf(course, professorId) : null;
  }
  async findTaughtCourses(professorId) {
    return [...this.securities.values()]
      .filter((c) => c.professors.some((p) => p.id === professorId))
      .map((c) => this.#withRulesOf(c, professorId));
  }
  async saveCourseSecurity(courseId, professorIds, level, overrides, limit = {}) {
    for (const professorId of professorIds) {
      const before = this.#withRulesOf(this.securities.get(courseId), professorId).security;
      const saved = { ...before, level, overrides, ...limit };
      if (professorId === 'p1') this.securities.get(courseId).security = saved;
      else this.otherSecurities.set(`${courseId}/${professorId}`, saved);
    }
  }
  confirmations = [];
  async saveSecondCheck(sessionId, studentId) {
    if (!this.confirmations.some((c) => c.sessionId === sessionId && c.studentId === studentId)) {
      this.confirmations.push({ sessionId, studentId });
    }
  }
  async findSecondChecks(sessionId) {
    return this.confirmations.filter((c) => c.sessionId === sessionId);
  }
}

/** Service with a fake repository and a clock the test can move: `clock.now = ...`. */
function setupService({ at = T0, events = null, level = null, overrides = {}, random = (min) => min } = {}) {
  const clock = { now: at };
  const now = () => clock.now;
  const repository = new FakeSessionsRepository();
  if (level) repository.securities.get('k1').security = { level, overrides };
  const tokenFactory = new QrTokenFactory(SECRET, now);
  const service = new SessionsService({ repository, tokenFactory, events, now, random });
  return { service, repository, clock };
}

test('getSession returns a ClassSession, or NotFoundError', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  const session = await service.getSession('s1');
  assert.ok(session instanceof ClassSession);
  assert.equal(session.id, 's1');
  await assert.rejects(service.getSession('missing'), { name: 'NotFoundError' });
});

test('getTeaching: who teaches the groups of the course; an unknown course is NotFoundError', async () => {
  const { service, repository } = setupService();
  repository.findTeaching = async (id) =>
    id === 'k1' ? { professorIds: ['p1', 'p2'], lessons: [{ professorId: 'p2', groupIds: ['g1'] }], sessions: [] } : null;
  assert.deepEqual((await service.getTeaching('k1')).professorsOf('g1'), ['p2']);
  await assert.rejects(service.getTeaching('kX'), { name: 'NotFoundError' });
});

test('getSessionsForProfessor: only that professor and day, ordered by startTime', async () => {
  const { service, repository } = setupService();
  repository.addSession({ id: 'late', startTime: new Date('2026-12-10T13:00:00Z') });
  repository.addSession({ id: 'early', startTime: new Date('2026-12-10T08:00:00Z') });
  repository.addSession({ id: 'other-prof', professorId: 'p2' });
  repository.addSession({ id: 'other-day', date: new Date('2026-12-11') });

  const sessions = await service.getSessionsForProfessor('p1', new Date('2026-12-10'));
  assert.deepEqual(sessions.map((s) => s.id), ['early', 'late']);
  assert.deepEqual(await service.getSessionsForProfessor('p1', new Date('2026-12-12')), []);
});

test('getSessionsForProfessor: the counter is for the groups of the session, or for the whole course', async () => {
  const { service, repository } = setupService();
  repository.addSession({ id: 'a', groups: asGroups(['g1', 'g2']) });
  repository.addSession({ id: 'b', groups: asGroups(['g3']) });
  repository.addSession({ id: 'c', groups: [] });
  const sessions = await service.getSessionsForProfessor('p1', new Date('2026-12-10'));
  assert.deepEqual(sessions.map((s) => [s.id, s.enrolledCount]), [['a', 3], ['b', 1], ['c', 5]]);
});

test('cancelSession: the listener gets the groups of the session', async () => {
  const { service, repository } = setupService();
  repository.addSession({ groups: asGroups(['g1']) });
  const listener = cancelRecorder();
  service.addSessionCancelledListener(listener);
  await service.cancelSession('s1', PROFESSOR, 'Salla në rinovim');
  assert.deepEqual(listener.cancelled[0].groups.map((g) => g.id), ['g1']);
});

test('getSessionsForProfessor: each session carries its course code and name', async () => {
  const { service, repository } = setupService();
  repository.addSession({ course: { code: 'DSS101', name: 'Dizajni i Sistemit të Softuerit' } });

  const [session] = await service.getSessionsForProfessor('p1', new Date('2026-12-10'));
  assert.ok(session instanceof ClassSession);
  assert.equal(session.courseCode, 'DSS101');
  assert.equal(session.courseName, 'Dizajni i Sistemit të Softuerit');
});

test('getSessionsForProfessor: invalid date or missing professor is InvalidInputError', async () => {
  const { service } = setupService();
  await assert.rejects(service.getSessionsForProfessor('p1', new Date('nonsense')), {
    name: 'InvalidInputError',
  });
  await assert.rejects(service.getSessionsForProfessor('p1', '2026-12-10'), {
    name: 'InvalidInputError',
  });
  await assert.rejects(service.getSessionsForProfessor('', new Date('2026-12-10')), {
    name: 'InvalidInputError',
  });
});

test('openSession: SCHEDULED → OPEN with exactly one new token (createdAt = now, 30 s)', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  const session = await service.openSession('s1', 'p1');

  assert.ok(session instanceof ClassSession);
  assert.equal(session.status, SessionStatus.OPEN);
  assert.equal(repository.sessions.get('s1').status, SessionStatus.OPEN);
  assert.equal(repository.tokens.length, 1);
  assert.equal(repository.tokens[0].sessionId, 's1');
  assert.equal(repository.tokens[0].createdAt, T0);
  assert.equal(repository.tokens[0].lifetime, 30);
});

test('openSession: another professor is ForbiddenError, nothing changes', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  await assert.rejects(service.openSession('s1', 'p2'), { name: 'ForbiddenError' });
  assert.equal(repository.sessions.get('s1').status, SessionStatus.SCHEDULED);
  assert.equal(repository.tokens.length, 0);
});

test('openSession: not SCHEDULED, or already ended, is InvalidStateError', async () => {
  const { service, repository, clock } = setupService();
  repository.addSession({ id: 'open', status: SessionStatus.OPEN });
  repository.addSession({ id: 'closed', status: SessionStatus.CLOSED });
  repository.addSession({ id: 'ended' });
  await assert.rejects(service.openSession('open', 'p1'), { name: 'InvalidStateError' });
  await assert.rejects(service.openSession('closed', 'p1'), { name: 'InvalidStateError' });
  await assert.rejects(service.openSession('missing', 'p1'), { name: 'NotFoundError' });

  clock.now = END; // exactly at endTime it may still be opened
  repository.addSession({ id: 'at-end' });
  await service.openSession('at-end', 'p1');
  clock.now = secondsAfter(END, 1);
  await assert.rejects(service.openSession('ended', 'p1'), { name: 'InvalidStateError' });
  assert.equal(repository.tokens.length, 1);
});

test('openSession: two concurrent opens, only one wins and one token is created', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  const results = await Promise.allSettled([
    service.openSession('s1', 'p1'),
    service.openSession('s1', 'p1'),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find((r) => r.reason).reason.name, 'InvalidStateError');
  assert.equal(repository.tokens.length, 1);
});

test('getCurrentToken: same token for 30 s, then a new one; old tokens are kept', async () => {
  const { service, repository, clock } = setupService();
  repository.addSession();
  await service.openSession('s1', 'p1');
  const first = await service.getCurrentToken('s1');
  assert.ok(first instanceof QrToken);

  clock.now = secondsAfter(T0, 30);
  assert.equal((await service.getCurrentToken('s1')).value, first.value);

  clock.now = secondsAfter(T0, 30.001);
  const second = await service.getCurrentToken('s1');
  assert.notEqual(second.value, first.value);
  assert.equal(second.createdAt, clock.now);
  assert.equal(repository.tokens.length, 2);
});

test('the lifetime given by QrTokenFactory is the one that is saved', async () => {
  const repository = new FakeSessionsRepository();
  const factory = new QrTokenFactory(SECRET, () => T0);
  const create = factory.create.bind(factory);
  factory.create = (sessionId) => new QrToken({ ...create(sessionId), lifetime: 60 });
  const service = new SessionsService({ repository, tokenFactory: factory, now: () => T0 });
  repository.addSession();

  await service.openSession('s1', 'p1');
  assert.equal(repository.tokens[0].lifetime, 60);
  // Still valid after 45 s, because it lives 60 s.
  const token = await new SessionsService({
    repository,
    tokenFactory: factory,
    now: () => secondsAfter(T0, 45),
  }).getCurrentToken('s1');
  assert.equal(token.value, repository.tokens[0].value);
});

test('getCurrentToken: only for an OPEN session', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  await assert.rejects(service.getCurrentToken('s1'), { name: 'InvalidStateError' });
  await assert.rejects(service.getCurrentToken('missing'), { name: 'NotFoundError' });
  assert.equal(repository.tokens.length, 0);
});

test('validateToken: returns the session up to 30 + 3 s, then InvalidTokenError', async () => {
  const { service, repository, clock } = setupService();
  repository.addSession();
  await service.openSession('s1', 'p1');
  const { value } = await service.getCurrentToken('s1');

  clock.now = secondsAfter(T0, 32);
  const session = await service.validateToken(value);
  assert.ok(session instanceof ClassSession);
  assert.equal(session.id, 's1');
  assert.equal(session.startTime, START); // what attendance uses for PRESENT / LATE

  clock.now = secondsAfter(T0, 33);
  await service.validateToken(value);
  clock.now = secondsAfter(T0, 34);
  await assert.rejects(service.validateToken(value), { name: 'InvalidTokenError' });
});

test('validateToken: empty, unknown, or session not OPEN is InvalidTokenError; nothing changes', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  await service.openSession('s1', 'p1');
  const { value } = await service.getCurrentToken('s1');

  await assert.rejects(service.validateToken(''), { name: 'InvalidTokenError' });
  await assert.rejects(service.validateToken(undefined), { name: 'InvalidTokenError' });
  await assert.rejects(service.validateToken('forged'), { name: 'InvalidTokenError' });

  repository.sessions.set('s1', { ...repository.sessions.get('s1'), status: SessionStatus.CLOSED });
  await assert.rejects(service.validateToken(value), { name: 'InvalidTokenError' });
  assert.equal(repository.tokens.length, 1);
});

// ---------- closing + Observer ----------

/** A listener that records which sessions it was told about. */
const recordingListener = () => ({
  closed: [],
  onSessionClosed(sessionId) {
    this.closed.push(sessionId);
  },
});

async function openedService() {
  const setup = setupService();
  setup.repository.addSession();
  await setup.service.openSession('s1', 'p1');
  return setup;
}

test('addSessionClosedListener: needs onSessionClosed; the same listener is kept once', async () => {
  const { service } = await openedService();
  assert.throws(() => service.addSessionClosedListener(null), { name: 'InvalidInputError' });
  assert.throws(() => service.addSessionClosedListener({}), { name: 'InvalidInputError' });

  const listener = recordingListener();
  service.addSessionClosedListener(listener);
  service.addSessionClosedListener(listener);
  await service.closeSession('s1', 'p1');
  assert.deepEqual(listener.closed, ['s1']);
});

test('closeSession: OPEN → CLOSED, every listener notified once, the token stops working', async () => {
  const { service, repository } = await openedService();
  const { value } = await service.getCurrentToken('s1');
  const a = recordingListener();
  const b = recordingListener();
  service.addSessionClosedListener(a);
  service.addSessionClosedListener(b);

  await service.closeSession('s1', 'p1');
  assert.equal(repository.sessions.get('s1').status, SessionStatus.CLOSED);
  assert.deepEqual(a.closed, ['s1']);
  assert.deepEqual(b.closed, ['s1']);
  await assert.rejects(service.validateToken(value), { name: 'InvalidTokenError' });
});

test('closeSession: wrong professor, not OPEN, or unknown session', async () => {
  const { service, repository } = await openedService();
  const listener = recordingListener();
  service.addSessionClosedListener(listener);
  repository.addSession({ id: 'scheduled' });

  await assert.rejects(service.closeSession('s1', 'p2'), { name: 'ForbiddenError' });
  await assert.rejects(service.closeSession('scheduled', 'p1'), { name: 'InvalidStateError' });
  await assert.rejects(service.closeSession('missing', 'p1'), { name: 'NotFoundError' });
  await service.closeSession('s1', 'p1');
  await assert.rejects(service.closeSession('s1', 'p1'), { name: 'InvalidStateError' });
  assert.deepEqual(listener.closed, ['s1']);
});

test('manual close and scheduler at the same moment: listeners notified exactly once', async () => {
  const { service, repository } = await openedService();
  const listener = recordingListener();
  service.addSessionClosedListener(listener);

  const [manual, auto] = await Promise.all([
    service.closeSession('s1', 'p1'),
    service.autoCloseExpired(secondsAfter(END, 1)),
  ]);
  assert.equal(manual, undefined); // the losing close is not an error
  assert.ok(auto === 0 || auto === 1);
  assert.equal(repository.sessions.get('s1').status, SessionStatus.CLOSED);
  assert.deepEqual(listener.closed, ['s1']);
});

test('autoCloseExpired: closes only OPEN sessions past endTime and counts them', async () => {
  const { service, repository } = setupService();
  const listener = recordingListener();
  service.addSessionClosedListener(listener);
  const later = new Date('2026-12-10T12:00:00Z');
  repository.addSession({ id: 'ended', status: SessionStatus.OPEN });
  repository.addSession({ id: 'running', status: SessionStatus.OPEN, endTime: later });
  repository.addSession({ id: 'scheduled' });

  assert.equal(await service.autoCloseExpired(END), 0); // exactly at endTime: not yet
  assert.equal(await service.autoCloseExpired(secondsAfter(END, 1)), 1);
  assert.equal(repository.sessions.get('ended').status, SessionStatus.CLOSED);
  assert.equal(repository.sessions.get('running').status, SessionStatus.OPEN);
  assert.equal(repository.sessions.get('scheduled').status, SessionStatus.SCHEDULED);
  assert.equal(await service.autoCloseExpired(secondsAfter(END, 2)), 0); // idempotent
  assert.deepEqual(listener.closed, ['ended']);
});

test('a failing listener is logged, the others are still notified, the session stays CLOSED', async (t) => {
  const log = t.mock.method(globalThis.console, 'error', () => {});
  const { service, repository } = await openedService();
  const after = recordingListener();
  service.addSessionClosedListener({
    onSessionClosed: async () => {
      throw new Error('attendance is down');
    },
  });
  service.addSessionClosedListener(after);

  await service.closeSession('s1', 'p1');
  assert.equal(repository.sessions.get('s1').status, SessionStatus.CLOSED);
  assert.deepEqual(after.closed, ['s1']);
  assert.equal(log.mock.callCount(), 1);
});

test('works with the real AttendanceService: scan (C3), then absences on close (C4)', async () => {
  const { service } = await openedService();
  const records = [];
  const absencesFor = [];
  const attendance = new AttendanceService({
    repository: {
      async create(data) {
        const record = { id: `r${records.length + 1}`, ...data };
        records.push(record);
        return record;
      },
      async findHomeGroup() {
        return null;
      },
      async createAbsentForMissing(sessionId, courseId) {
        absencesFor.push({ sessionId, courseId });
      },
    },
    sessions: service,
    visits: new VisitService({ repository: {}, policy: new SameWeekVisitPolicy() }),
    validator: new ScanValidator([]),
    now: () => T0,
  });
  service.addSessionClosedListener(attendance);

  const { value } = await service.getCurrentToken('s1');
  assert.equal((await attendance.scan(value, 'student1')).status, 'PRESENT');
  await assert.rejects(attendance.scan('forged', 'student1'), { reason: 'INVALID_TOKEN' });

  await service.closeSession('s1', 'p1');
  assert.deepEqual(absencesFor, [{ sessionId: 's1', courseId: 'k1' }]);
});

// ---------- SessionScheduler ----------

/** Lets the async tick() finish after the fake clock fired it. */
const flush = () => setImmediate();

function fakeAutoCloser({ fail = false } = {}) {
  return {
    calls: [],
    async autoCloseExpired(now) {
      this.calls.push(now);
      if (fail) throw new Error('database is down');
      return 0;
    },
  };
}

test('SessionScheduler: runs immediately on start, then every 60 s', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const service = fakeAutoCloser();
  const scheduler = new SessionScheduler(service);
  scheduler.start();
  assert.equal(service.calls.length, 1); // closes what ended while the server was down
  assert.ok(service.calls[0] instanceof Date);

  t.mock.timers.tick(59_999);
  assert.equal(service.calls.length, 1);
  t.mock.timers.tick(1);
  assert.equal(service.calls.length, 2);
  t.mock.timers.tick(60_000);
  assert.equal(service.calls.length, 3);
  scheduler.stop();
});

test('SessionScheduler: a second start() creates no second timer; stop() stops it', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const service = fakeAutoCloser();
  const scheduler = new SessionScheduler(service, 1000);
  scheduler.start();
  scheduler.start();
  t.mock.timers.tick(1000);
  assert.equal(service.calls.length, 2);

  scheduler.stop();
  t.mock.timers.tick(5000);
  assert.equal(service.calls.length, 2);
});

test('SessionScheduler: an error is logged and the timer keeps running', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const log = t.mock.method(globalThis.console, 'error', () => {});
  const service = fakeAutoCloser({ fail: true });
  const scheduler = new SessionScheduler(service, 1000);
  scheduler.start();
  await flush();
  t.mock.timers.tick(1000);
  await flush();

  assert.equal(service.calls.length, 2);
  assert.equal(log.mock.callCount(), 2);
  scheduler.stop();
});

test('SessionScheduler + SessionsService: an expired session gets closed by the timer', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { service, repository } = setupService();
  repository.addSession({ status: SessionStatus.OPEN, endTime: new Date(Date.now() - 1000) });
  const listener = recordingListener();
  service.addSessionClosedListener(listener);

  const scheduler = new SessionScheduler(service);
  scheduler.start();
  await flush();
  assert.equal(repository.sessions.get('s1').status, SessionStatus.CLOSED);
  assert.deepEqual(listener.closed, ['s1']);
  scheduler.stop();
});

// ---------- State pattern ----------

const stateOf = (status) => makeSession({ status }).state;

test('State: SCHEDULED may open, cancel and extend, not close', () => {
  const session = makeSession();
  assert.equal(session.state.open(session, T0), SessionStatus.OPEN);
  assert.equal(session.state.cancel(session), SessionStatus.CANCELLED);
  assert.equal(session.state.extend(session), SessionStatus.SCHEDULED);
  assert.throws(() => session.state.close(session), { name: 'InvalidStateError' });
  assert.throws(() => session.state.open(session, secondsAfter(END, 1)), { name: 'InvalidStateError' });
});

test('State: OPEN may close and extend, not open or cancel; only OPEN accepts scans', () => {
  const open = stateOf(SessionStatus.OPEN);
  assert.equal(open.close(), SessionStatus.CLOSED);
  assert.equal(open.extend(), SessionStatus.OPEN);
  assert.throws(() => open.open(makeSession(), T0), { name: 'InvalidStateError' });
  assert.throws(() => open.cancel(), { name: 'InvalidStateError' });
  for (const status of Object.values(SessionStatus)) {
    assert.equal(stateOf(status).acceptsScans(), status === SessionStatus.OPEN);
  }
});

test('State: CLOSED and CANCELLED are final', () => {
  for (const status of [SessionStatus.CLOSED, SessionStatus.CANCELLED]) {
    const session = makeSession({ status });
    for (const move of ['open', 'close', 'cancel', 'extend']) {
      assert.throws(() => session.state[move](session, T0), { name: 'InvalidStateError' }, `${status}.${move}`);
    }
  }
});

test('ClassSession: an unknown status is refused; lateAfter uses lateAfterMinutes', () => {
  assert.throws(() => makeSession({ status: 'PAUSED' }), RangeError);
  assert.deepEqual(makeSession({ lateAfterMinutes: 10 }).lateAfter(), secondsAfter(START, 600));
});

test('ClassSession.fromRecord gives the room, its location (for the geofence check) and the groups', () => {
  const location = { id: 'l1', name: 'UBT Ferizaj', latitude: 42.6, longitude: 21.1, radiusMeters: 60 };
  const session = ClassSession.fromRecord({
    ...makeSession(),
    room: { id: 'r1', name: 'D101', capacity: 40, location: { ...location, groupPrefix: 'GF' } },
    groups: [
      { group: { id: 'g1', name: 'G1a', direction: { name: 'Softuerike' } } },
      { group: { id: 'g2', name: 'GFE', direction: null } },
    ],
  });
  assert.deepEqual(session.room, { id: 'r1', name: 'D101' });
  assert.deepEqual(session.location, location);
  assert.deepEqual(session.groups, [
    { id: 'g1', name: 'G1a', direction: 'Softuerike' },
    { id: 'g2', name: 'GFE', direction: null },
  ]);
  assert.deepEqual(session.with({ status: SessionStatus.OPEN }).groups, session.groups);
});

test('ClassSession without groups or room: the whole course, no location', () => {
  const session = ClassSession.fromRecord({ ...makeSession() });
  assert.deepEqual([session.groups, session.location], [[], null]);
});

test('TimetableSessionFactory: each session gets the groups of its lesson', () => {
  const day = new Date('2026-10-05T00:00:00Z'); // a Monday
  const slot = { courseId: 'k1', professorId: 'p1', roomId: 'r1', weekday: 1, startTime: '10:00', endTime: '11:30', lateAfterMinutes: 15 };
  const sessions = new TimetableSessionFactory().create(
    { startDate: day, endDate: day, teachingWeeks: 1, holidays: [] },
    [{ ...slot, id: 'a', groupIds: ['g1', 'g2'] }, { ...slot, id: 'b' }],
    day,
  );
  assert.deepEqual(sessions.map((s) => s.groupIds), [['g1', 'g2'], []]);
});

// ---------- signed QR tokens ----------

test('QrTokenFactory: isAuthentic accepts its own values only', () => {
  const factory = new QrTokenFactory(SECRET);
  const { value } = factory.create('s1');
  assert.equal(factory.isAuthentic(value), true);

  const [random, signature] = value.split('.');
  const flipped = signature[0] === 'A' ? `B${signature.slice(1)}` : `A${signature.slice(1)}`;
  assert.equal(factory.isAuthentic(`${random}.${flipped}`), false);
  assert.equal(new QrTokenFactory('another-secret-0123456789').isAuthentic(value), false);
  for (const bad of ['', 'forged', random, `${value}x`, null, 42]) assert.equal(factory.isAuthentic(bad), false);
});

test('QrTokenFactory: a short or missing secret is refused', () => {
  assert.throws(() => new QrTokenFactory(), /signing secret/);
  assert.throws(() => new QrTokenFactory('short'), /signing secret/);
});

test('validateToken: a value without a valid signature never reaches the database', async () => {
  const { service, repository } = await openedService();
  const other = new QrTokenFactory('another-secret-0123456789').create('s1').value;
  for (const value of ['forged', other, '', undefined]) {
    await assert.rejects(service.validateToken(value), { name: 'InvalidTokenError' });
  }
  assert.equal(repository.tokenLookups, 0);
});

test('openSession saves openedAt and closeSession saves closedAt', async () => {
  const { service, repository, clock } = await openedService();
  assert.equal(repository.sessions.get('s1').openedAt, T0);
  clock.now = secondsAfter(T0, 600);
  await service.closeSession('s1', 'p1');
  assert.equal(repository.sessions.get('s1').closedAt, clock.now);
});

// ---------- cancel + extend ----------

const ADMIN = { id: 'admin1', role: 'ADMIN' };
const PROFESSOR = { id: 'p1', role: 'PROFESSOR' };

const cancelRecorder = () => ({
  cancelled: [],
  onSessionCancelled(session) {
    this.cancelled.push(session);
  },
});

test('cancelSession: SCHEDULED → CANCELLED with the reason; listeners get the session once', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  const listener = cancelRecorder();
  service.addSessionCancelledListener(listener);
  service.addSessionCancelledListener(listener);

  const session = await service.cancelSession('s1', PROFESSOR, '  Profesori është i sëmurë  ');
  assert.equal(session.status, SessionStatus.CANCELLED);
  assert.equal(session.cancelReason, 'Profesori është i sëmurë');
  assert.equal(repository.sessions.get('s1').status, SessionStatus.CANCELLED);
  assert.equal(listener.cancelled.length, 1);
  assert.equal(listener.cancelled[0].id, 's1');
  await assert.rejects(service.openSession('s1', 'p1'), { name: 'InvalidStateError' });
});

test('cancelSession: the admin may cancel any session, another professor may not', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  await assert.rejects(service.cancelSession('s1', { id: 'p2', role: 'PROFESSOR' }, 'Arsye'), {
    name: 'ForbiddenError',
  });
  assert.equal((await service.cancelSession('s1', ADMIN, 'Salla në rinovim')).status, SessionStatus.CANCELLED);
});

test('cancelSession: an OPEN session or a missing reason is refused', async () => {
  const { service } = await openedService();
  await assert.rejects(service.cancelSession('s1', PROFESSOR, 'Arsye'), { name: 'InvalidStateError' });
  await assert.rejects(service.cancelSession('s1', PROFESSOR, ' a '), { name: 'InvalidInputError' });
  await assert.rejects(service.cancelSession('s1', PROFESSOR, undefined), { name: 'InvalidInputError' });
});

test('cancelSession: two concurrent cancels, one wins, listeners notified once', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  const listener = cancelRecorder();
  service.addSessionCancelledListener(listener);
  const results = await Promise.allSettled([
    service.cancelSession('s1', PROFESSOR, 'Arsye 1'),
    service.cancelSession('s1', ADMIN, 'Arsye 2'),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(listener.cancelled.length, 1);
});

test('extendSession: moves endTime later for SCHEDULED and OPEN sessions', async () => {
  const { service, repository } = await openedService();
  const session = await service.extendSession('s1', 'p1', 15);
  assert.deepEqual(session.endTime, secondsAfter(END, 900));
  assert.deepEqual(repository.sessions.get('s1').endTime, secondsAfter(END, 900));
  assert.equal(session.status, SessionStatus.OPEN);
});

test('extendSession: minutes outside 5–120, another professor, or a final session are refused', async () => {
  const { service, repository } = await openedService();
  for (const minutes of [4, 121, 7.5, '10']) {
    await assert.rejects(service.extendSession('s1', 'p1', minutes), { name: 'InvalidInputError' });
  }
  await assert.rejects(service.extendSession('s1', 'p2', 10), { name: 'ForbiddenError' });
  repository.addSession({ id: 'closed', status: SessionStatus.CLOSED });
  await assert.rejects(service.extendSession('closed', 'p1', 10), { name: 'InvalidStateError' });
});

// ---------- timetable ----------

const day = (iso) => new Date(`${iso}T00:00:00Z`);
const SEMESTER = { id: 'sem1', name: 'Test', startDate: day('2026-10-05'), endDate: day('2026-10-18'), teachingWeeks: 2, holidays: [day('2026-10-12')] };
const slot = (overrides = {}) => ({
  id: 'slot1',
  courseId: 'k1',
  professorId: 'p1',
  roomId: 'r1',
  weekday: 3,
  startTime: '10:00',
  endTime: '11:30',
  lateAfterMinutes: 10,
  ...overrides,
});

test('TimetableSessionFactory: one session per matching weekday, holidays skipped', () => {
  const factory = new TimetableSessionFactory();
  const sessions = factory.create(SEMESTER, [slot(), slot({ id: 'slot2', weekday: 1 })], day('2026-10-01'));
  assert.deepEqual(
    sessions.map((s) => `${s.timetableSlotId} ${TimetableSessionFactory.dayKey(s.date)}`),
    ['slot2 2026-10-05', 'slot1 2026-10-07', 'slot1 2026-10-14'],
  ); // ordered by date; Monday 12 October is a holiday
  const first = sessions.find((s) => s.timetableSlotId === 'slot1');
  assert.deepEqual(first.startTime, new Date(2026, 9, 7, 10, 0)); // local time
  assert.deepEqual(first.endTime, new Date(2026, 9, 7, 11, 30));
  assert.equal(first.lateAfterMinutes, 10);
});

test('TimetableSessionFactory: each session remembers the normal day of its lesson', () => {
  const [session] = new TimetableSessionFactory().create(SEMESTER, [slot()], day('2026-10-01'));
  assert.deepEqual(session.originalDate, day('2026-10-07'));
});

test('TimetableSessionFactory: nothing before `from`, a Sunday slot uses ISO weekday 7', () => {
  const factory = new TimetableSessionFactory();
  const later = factory.create(SEMESTER, [slot()], day('2026-10-10'));
  assert.deepEqual(later.map((s) => TimetableSessionFactory.dayKey(s.date)), ['2026-10-14']);
  const sunday = factory.create(SEMESTER, [slot({ weekday: 7 })], day('2026-10-01'));
  assert.deepEqual(sunday.map((s) => TimetableSessionFactory.dayKey(s.date)), ['2026-10-11', '2026-10-18']);
});

/** A service whose "today" is 1 October 2026, with one course, two rooms and the semester. */
function timetableService() {
  const setup = setupService({ at: new Date(2026, 9, 1, 8, 0) });
  const { repository } = setup;
  repository.semesters.set('sem1', SEMESTER);
  repository.courses.set('k1', { id: 'k1', code: 'DEV101', semesterId: 'sem1', lateAfterMinutes: 10, professors: [{ id: 'p1' }], groups: [] });
  repository.courses.set('k2', { id: 'k2', code: 'DEV102', semesterId: 'sem1', lateAfterMinutes: 15, professors: [{ id: 'p2' }, { id: 'p1' }], groups: [] });
  repository.courses.set('old', { id: 'old', code: 'OLD1', semesterId: 'sem0', lateAfterMinutes: 15, professors: [{ id: 'p1' }], groups: [] });
  // Two courses for groups: k3 for g1, g2 and g3, k4 only for g1.
  repository.courses.set('k3', { id: 'k3', code: 'DSS301', semesterId: 'sem1', lateAfterMinutes: 15, professors: [{ id: 'p1' }, { id: 'p2' }], groups: asGroups(['g1', 'g2', 'g3']) });
  repository.courses.set('k4', { id: 'k4', code: 'JAVA301', semesterId: 'sem1', lateAfterMinutes: 15, professors: [{ id: 'p2' }], groups: asGroups(['g1']) });
  repository.rooms.set('r1', { id: 'r1', name: 'A1' });
  repository.rooms.set('r2', { id: 'r2', name: 'B2' });
  return setup;
}

const slotInput = (overrides = {}) => ({
  courseId: 'k1',
  professorId: 'p1',
  roomId: 'r1',
  weekday: 3,
  startTime: '10:00',
  endTime: '11:30',
  ...overrides,
});

test('saveTimetableSlot: creates the sessions of the lesson at once; updating again creates nothing', async () => {
  const { service, repository } = timetableService();
  const saved = await service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput());

  assert.deepEqual(saved.sessions, { created: 2, changed: 0, removed: 0 });
  assert.deepEqual(await service.updateSemesterSessions(ADMIN, 'sem1'), { created: 0, removed: 0 });
  const sessions = [...repository.sessions.values()];
  assert.equal(sessions.length, 2);
  assert.ok(sessions.every((s) => s.lateAfterMinutes === 10 && s.roomId === 'r1'));
  await assert.rejects(service.updateSemesterSessions(ADMIN, 'missing'), { name: 'NotFoundError' });
});

test('saveTimetableSlot: a room or professor that is busy at that time is refused', async () => {
  const { service } = timetableService();
  await service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput());

  await assert.rejects(
    service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput({ courseId: 'k2', professorId: 'p2', startTime: '11:00', endTime: '12:00' })),
    { name: 'InvalidStateError', message: /Salla A1/ },
  );
  await assert.rejects(
    service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput({ courseId: 'k2', roomId: 'r2', startTime: '09:00', endTime: '10:30' })),
    { name: 'InvalidStateError', message: /Profesori/ },
  );
  // Back to back in the same room, or the same time on another day, is fine.
  await service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput({ courseId: 'k2', professorId: 'p2', startTime: '11:30', endTime: '13:00' }));
  await service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput({ weekday: 4 }));
});

test('saveTimetableSlot: course outside the semester, wrong professor, bad day or time', async () => {
  const { service } = timetableService();
  const bad = [
    [slotInput({ courseId: 'old' }), 'InvalidInputError'],
    [slotInput({ professorId: 'p2' }), 'InvalidInputError'],
    [slotInput({ weekday: 0 }), 'InvalidInputError'],
    [slotInput({ startTime: '11:30', endTime: '10:00' }), 'InvalidInputError'],
    [slotInput({ startTime: '25:00' }), 'InvalidInputError'],
    [slotInput({ roomId: 'nowhere' }), 'NotFoundError'],
  ];
  for (const [input, name] of bad) {
    await assert.rejects(service.saveTimetableSlot(ADMIN, null, 'sem1', input), { name }, JSON.stringify(input));
  }
  await assert.rejects(service.saveTimetableSlot(ADMIN, null, 'missing', slotInput()), { name: 'NotFoundError' });
});

test('saveTimetableSlot: changing a slot moves its future generated sessions', async () => {
  const { service, repository } = timetableService();
  const saved = await service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput());
  assert.equal(saved.roomName, 'A1');
  assert.equal(saved.courseCode, 'DEV101');

  await service.saveTimetableSlot(ADMIN, saved.id, null, slotInput({ weekday: 1, roomId: 'r2' }));
  const dates = [...repository.sessions.values()].map((s) => `${TimetableSessionFactory.dayKey(s.date)} ${s.roomId}`);
  assert.deepEqual(dates, ['2026-10-05 r2']); // the 12th is a holiday
});

test('deleteTimetableSlot: removes future SCHEDULED sessions, keeps sessions that took place', async () => {
  const { service, repository } = timetableService();
  const saved = await service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput());
  const [first] = [...repository.sessions.values()];
  repository.sessions.set(first.id, { ...first, status: SessionStatus.CLOSED });

  assert.deepEqual(await service.deleteTimetableSlot(ADMIN, saved.id), { removedSessions: 1 });
  assert.equal(repository.sessions.size, 1);
  assert.deepEqual(await service.listTimetable('sem1'), []);
  await assert.rejects(service.deleteTimetableSlot(ADMIN, saved.id), { name: 'NotFoundError' });
});

test('createSession: a one-off session with the course late tolerance', async () => {
  const { service } = timetableService();
  const session = await service.createSession(ADMIN, {
    courseId: 'k2',
    professorId: 'p2',
    roomId: 'r2',
    date: '2026-10-03',
    startTime: '14:00',
    endTime: '15:00',
  });
  assert.ok(session instanceof ClassSession);
  assert.equal(session.status, SessionStatus.SCHEDULED);
  assert.equal(session.lateAfterMinutes, 15);
  assert.deepEqual(session.startTime, new Date(2026, 9, 3, 14, 0));

  const past = { courseId: 'k2', professorId: 'p2', roomId: 'r2', date: '2026-09-30', startTime: '14:00', endTime: '15:00' };
  await assert.rejects(service.createSession(ADMIN, past), { name: 'InvalidInputError' });
  await assert.rejects(service.createSession(ADMIN, { ...past, date: '2026-10-03', roomId: 'x' }), { name: 'NotFoundError' });
  await assert.rejects(service.createSession(ADMIN, { ...past, date: '2026-13-03' }), { name: 'InvalidInputError' });
});

// ---------- lessons for groups ----------

const names = (lesson) => lesson.groups.map((g) => g.name);

test('saveTimetableSlot: only groups that take the course, and at least one if it has groups', async () => {
  const { service } = timetableService();
  const save = (overrides) => service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput(overrides));
  await assert.rejects(save({ courseId: 'k4', professorId: 'p2', groupIds: ['g1', 'g2'] }), { name: 'InvalidInputError', message: /JAVA301/ });
  await assert.rejects(save({ courseId: 'k1', groupIds: ['g1'] }), { name: 'InvalidInputError' });
  await assert.rejects(save({ courseId: 'k3' }), { name: 'InvalidInputError', message: /së paku një grup/ });
  assert.deepEqual(names(await save({ courseId: 'k3', groupIds: ['g1', 'g2'] })), ['G1', 'G2']);
});

test('saveTimetableSlot: the same lesson for another group joins the existing one, also in its sessions', async () => {
  const { service, repository } = timetableService();
  const lesson = slotInput({ courseId: 'k3', groupIds: ['g1'] });
  const first = await service.saveTimetableSlot(ADMIN, null, 'sem1', lesson);

  const joined = await service.saveTimetableSlot(ADMIN, null, 'sem1', { ...lesson, groupIds: ['g1', 'g2'] });
  assert.equal(joined.id, first.id);
  assert.deepEqual(names(joined), ['G1', 'G2']);
  assert.equal(repository.slots.size, 1);
  const sessions = await service.listSessions({ from: SEMESTER.startDate, to: SEMESTER.endDate });
  assert.equal(sessions.length, 2); // one session a week, so one QR code
  for (const session of sessions) assert.deepEqual(names(session), ['G1', 'G2']);

  await assert.rejects(service.saveTimetableSlot(ADMIN, null, 'sem1', lesson), { name: 'InvalidStateError', message: /ekziston/ });
});

test('saveTimetableSlot: a group cannot be in two lessons at once, also when it joins one', async () => {
  const { service } = timetableService();
  const save = (overrides) => service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput(overrides));
  await save({ courseId: 'k4', professorId: 'p2', roomId: 'r2', groupIds: ['g1'] });
  const clash = { name: 'InvalidStateError', message: /Grupi G1 ka orë tjetër 10:00–11:30 \(JAVA301\)/ };
  await assert.rejects(save({ courseId: 'k3', groupIds: ['g1', 'g2'], startTime: '11:00', endTime: '12:00' }), clash);
  await save({ courseId: 'k3', groupIds: ['g2'] });
  await assert.rejects(save({ courseId: 'k3', groupIds: ['g1'] }), clash);
  // Right after the other lesson is fine.
  await save({ courseId: 'k3', groupIds: ['g1'], startTime: '11:30', endTime: '12:00' });
});

test('saveTimetableSlot: an old lesson without groups keeps all the groups of its course busy', async () => {
  const { service, repository } = timetableService();
  await repository.createSlot({ ...slotInput({ courseId: 'k3', roomId: 'r2' }), semesterId: 'sem1' });
  const save = (overrides) => service.saveTimetableSlot(ADMIN, null, 'sem1', slotInput(overrides));
  await assert.rejects(save({ courseId: 'k4', professorId: 'p2', groupIds: ['g1'] }), { message: /Grupi G1/ });
  await assert.rejects(save({ courseId: 'k3', roomId: 'r2', groupIds: ['g1'] }), { message: /ekziston/ });
});

test('saveTimetableSlot: changing the groups of a lesson changes its future sessions', async () => {
  const { service } = timetableService();
  const lesson = slotInput({ courseId: 'k3', groupIds: ['g1', 'g2'] });
  const { id } = await service.saveTimetableSlot(ADMIN, null, 'sem1', lesson);
  await service.saveTimetableSlot(ADMIN, id, null, { ...lesson, groupIds: ['g3'] });
  const sessions = await service.listSessions({ from: SEMESTER.startDate, to: SEMESTER.endDate });
  assert.deepEqual(sessions.map(names), [['G3'], ['G3']]);
});

test('saveTimetableSlot: a lesson changed into another existing one is a clash, not a join', async () => {
  const { service } = timetableService();
  const lesson = slotInput({ courseId: 'k3', groupIds: ['g1'] });
  await service.saveTimetableSlot(ADMIN, null, 'sem1', lesson);
  const other = await service.saveTimetableSlot(ADMIN, null, 'sem1', { ...lesson, weekday: 4, groupIds: ['g2'] });
  await assert.rejects(service.saveTimetableSlot(ADMIN, other.id, null, { ...lesson, groupIds: ['g2'] }), { message: /Salla A1/ });
});

test('createSession: busy room, professor or group is refused; the same session gets the group', async () => {
  const { service, repository } = timetableService();
  const input = { courseId: 'k3', professorId: 'p1', roomId: 'r1', date: '2026-10-03', startTime: '14:00', endTime: '15:00', groupIds: ['g1'] };
  const first = await service.createSession(ADMIN, input);
  assert.deepEqual(names(first), ['G1']);

  const joined = await service.createSession(ADMIN, { ...input, groupIds: ['g2'] });
  assert.equal(joined.id, first.id);
  assert.deepEqual(names(joined), ['G1', 'G2']);
  await assert.rejects(service.createSession(ADMIN, input), { name: 'InvalidStateError', message: /ekziston/ });

  const later = { ...input, startTime: '14:30', endTime: '15:30', groupIds: ['g3'] };
  await assert.rejects(service.createSession(ADMIN, later), { message: /Salla A1 është e zënë 14:00–15:00 \(DSS301\)/ });
  await assert.rejects(service.createSession(ADMIN, { ...later, roomId: 'r2' }), { message: /Profesori/ });
  const otherRoom = { ...later, roomId: 'r2', professorId: 'p2' };
  await assert.rejects(service.createSession(ADMIN, { ...otherRoom, groupIds: ['g2'] }), { message: /Grupi G2/ });
  await service.createSession(ADMIN, otherRoom);

  // A cancelled session takes no room.
  await service.cancelSession(first.id, ADMIN, 'Salla në rinovim');
  assert.notEqual((await service.createSession(ADMIN, { ...input, groupIds: ['g1', 'g2'] })).id, first.id);
  assert.equal(repository.sessions.size, 3);
});

test('listSessions: the period must be valid and at most a year', async () => {
  const { service, repository } = setupService();
  repository.addSession();
  assert.equal((await service.listSessions({ from: day('2026-12-01'), to: day('2026-12-31') })).length, 1);
  await assert.rejects(service.listSessions({ from: day('2026-12-31'), to: day('2026-12-01') }), { name: 'InvalidInputError' });
  await assert.rejects(service.listSessions({ from: day('2025-01-01'), to: day('2026-12-01') }), { name: 'InvalidInputError' });
});

// ---------- live events (Phase 7) ----------

class RecordingPublisher {
  events = [];
  publish(topic, type, data) { this.events.push({ topic, type, data }); }
}

test('live events: open publishes STATE and the first TOKEN; a rotation publishes the new TOKEN only', async () => {
  const events = new RecordingPublisher();
  const { service, repository, clock } = setupService({ events });
  repository.addSession();
  await service.openSession('s1', 'p1');
  assert.deepEqual(events.events.map((e) => [e.topic, e.type, e.data.status]), [
    ['session:s1', 'state', 'OPEN'],
    ['session:s1', 'token', undefined],
  ]);
  const first = events.events[1].data;
  assert.equal((await service.getCurrentToken('s1')).value, first.value); // still valid: nothing new
  assert.equal(events.events.length, 2);

  clock.now = secondsAfter(T0, 31);
  const second = await service.getCurrentToken('s1');
  assert.deepEqual(events.events.at(-1), {
    topic: 'session:s1',
    type: 'token',
    data: { value: second.value, expiresAt: second.expiresAt(), seconds: 30 },
  });
});

test('live events: extend, close and cancel publish STATE', async () => {
  const events = new RecordingPublisher();
  const { service, repository } = setupService({ events });
  repository.addSession();
  await service.openSession('s1', 'p1');
  await service.extendSession('s1', 'p1', 15);
  await service.closeSession('s1', 'p1');
  repository.addSession({ id: 's2' });
  await service.cancelSession('s2', { id: 'p1', role: 'PROFESSOR' }, 'Profesori mungon');
  const states = events.events.filter((e) => e.type === 'state').map((e) => [e.topic, e.data.status]);
  assert.deepEqual(states, [
    ['session:s1', 'OPEN'],
    ['session:s1', 'OPEN'], // extended: same status, new endTime
    ['session:s1', 'CLOSED'],
    ['session:s2', 'CANCELLED'],
  ]);
  assert.equal(events.events.filter((e) => e.type === 'state')[1].data.endTime.getTime(), END.getTime() + 15 * 60_000);
});

test('live events: a failing publisher never breaks the operation', async (t) => {
  t.mock.method(globalThis.console, 'error', () => {});
  const { service, repository } = setupService({ events: { publish() { throw new Error('down'); } } });
  repository.addSession();
  assert.equal((await service.openSession('s1', 'p1')).status, 'OPEN');
});

test('getCurrentToken with a professor: only the session\'s own professor; getOwnSession too', async () => {
  const { service } = await openedService();
  assert.ok((await service.getCurrentToken('s1', 'p1')).value);
  await assert.rejects(service.getCurrentToken('s1', 'p2'), { name: 'ForbiddenError' });
  assert.equal((await service.getOwnSession('s1', 'p1')).id, 's1');
  await assert.rejects(service.getOwnSession('s1', 'p2'), { name: 'ForbiddenError' });
  await assert.rejects(service.getOwnSession('missing', 'p1'), { name: 'NotFoundError' });
});

// ---------- security levels ----------

const course = { lateAfterMinutes: 15 };

test('SecurityPolicyFactory: the three levels; nothing chosen means Standard', () => {
  const factory = new SecurityPolicyFactory();
  const pick = (level) => {
    const p = factory.create(level ? { level } : {}, course);
    return [p.level, p.codeSeconds, p.twoCodes, p.scanMinutes, p.lateAfterMinutes, p.location, p.secondCheck, p.unusualScans];
  };
  assert.deepEqual(pick('RELAXED'), ['RELAXED', 10, false, 0, 15, false, false, 'SAVE']);
  assert.deepEqual(pick(null), ['STANDARD', 5, true, 0, 15, true, false, 'LIST']);
  assert.deepEqual(pick('STRICT'), ['STRICT', 5, true, 20, 10, true, true, 'LIST']); // "I decide" is not built yet
  const strict = factory.create({ level: 'STRICT' }, course);
  assert.equal(strict.campusNetwork, false); // checks that are not built stay off
  assert.equal(strict.custom, false);
  assert.ok(Object.isFrozen(strict));
});

test('SecurityPolicyFactory: a changed setting makes it custom; the admin\'s location rule wins', () => {
  const factory = new SecurityPolicyFactory();
  const custom = factory.create({ level: 'STANDARD', overrides: { codeSeconds: 10, lateAfterMinutes: 5 } }, course);
  assert.deepEqual([custom.custom, custom.codeSeconds, custom.lateAfterMinutes], [true, 10, 5]);
  const required = factory.create({ level: 'RELAXED' }, { ...course, requireLocation: true });
  assert.deepEqual([required.location, required.custom], [true, false]);
});

test('SecurityPolicyFactory.cleanOverrides: only built settings with allowed values are saved', () => {
  const factory = new SecurityPolicyFactory();
  assert.deepEqual(factory.cleanOverrides('STANDARD', { codeSeconds: 10, twoCodes: true }), { codeSeconds: 10 });
  assert.deepEqual(factory.cleanOverrides('STRICT', { secondCheck: false }), { secondCheck: false });
  for (const [level, overrides] of [
    ['HARD', {}],
    ['STANDARD', { colour: true }],
    ['STANDARD', { codeSeconds: 7 }],
    ['STANDARD', { twoCodes: 'no' }],
    ['RELAXED', { campusNetwork: true }],
    ['STANDARD', { unusualScans: 'DECIDE' }],
  ]) {
    assert.throws(() => factory.cleanOverrides(level, overrides), { name: 'InvalidInputError' }, JSON.stringify(overrides));
  }
});

test('openSession: the session keeps the settings it was opened with; the code lives that long', async () => {
  const { service, repository } = setupService({ level: 'STRICT' });
  repository.addSession({ lateAfterMinutes: 15 });
  const session = await service.openSession('s1', 'p1');
  assert.equal(session.security.level, 'STRICT');
  assert.equal(session.lateAfterMinutes, 10);
  assert.equal(repository.sessions.get('s1').lateAfterMinutes, 10);
  assert.equal(repository.tokens[0].lifetime, 5);

  // Changing the course afterwards does not touch the running session.
  repository.securities.get('k1').security = { level: 'RELAXED', overrides: {} };
  assert.equal((await service.getSession('s1')).security.level, 'STRICT');
  assert.equal((await service.getCurrentToken('s1')).lifetime, 5);
});

test('a course nobody configured is opened with Standard', async () => {
  const { service, repository } = setupService();
  repository.securities.get('k1').security = null;
  repository.addSession();
  const session = await service.openSession('s1', 'p1');
  assert.deepEqual([session.security.level, session.security.twoCodes], ['STANDARD', true]);
});

/** An open Standard session (5 s codes, two in a row) and the first `count` codes of its screen. */
async function screenCodes(count, options = {}) {
  const setup = setupService({ level: 'STANDARD', ...options });
  setup.repository.addSession();
  await setup.service.openSession('s1', 'p1');
  const codes = [await setup.service.getCurrentToken('s1')];
  for (let n = 1; n < count; n++) {
    setup.clock.now = secondsAfter(T0, n * 5.25);
    codes.push(await setup.service.getCurrentToken('s1'));
  }
  return { ...setup, codes };
}

test('two codes in a row: the QR text is marked and two consecutive codes are accepted', async () => {
  const { service, codes, clock } = await screenCodes(2);
  assert.equal(codes[0].qrText(), `${codes[0].value}~2`);
  const [a, b] = codes.map((c) => c.value);
  assert.equal((await service.validateToken(`${a}~${b}`)).id, 's1');
  assert.equal((await service.validateToken(`${b}~${a}`)).id, 's1'); // the order sent does not matter
  clock.now = secondsAfter(T0, 5.25 + 5 + 3.1); // the second code is past its lifetime and grace
  await assert.rejects(service.validateToken(`${a}~${b}`), { name: 'InvalidTokenError' });
});

test('two codes in a row: one code, the same code twice, or codes with a gap are refused', async () => {
  const { service, codes } = await screenCodes(3);
  const [a, b, c] = codes.map((code) => code.value);
  for (const value of [c, `${c}~${c}`, `${a}~${c}`, `${b}~forged`, `${a}~${b}~${c}`, `${b}~`]) {
    await assert.rejects(service.validateToken(value), { name: 'InvalidTokenError' }, value);
  }
  assert.equal((await service.validateToken(`${b}~${c}`)).id, 's1');
});

test('two screens asking at the same moment get the same new code', async () => {
  const { service, repository, clock } = await screenCodes(1);
  clock.now = secondsAfter(T0, 6);
  const [a, b] = await Promise.all([service.getCurrentToken('s1'), service.getCurrentToken('s1', 'p1')]);
  assert.equal(a.value, b.value);
  assert.equal(repository.tokens.length, 2);
});

test('scan window: after 20 minutes of a Strict class a valid code says scanning is closed', async () => {
  const { service, repository, clock } = setupService({ level: 'STRICT', overrides: { secondCheck: false } });
  repository.addSession();
  await service.openSession('s1', 'p1'); // opened at 09:05, five minutes after the start
  const pairAt = async (minutes) => {
    clock.now = secondsAfter(START, minutes * 60);
    const first = await service.getCurrentToken('s1');
    clock.now = secondsAfter(clock.now, 5.25);
    return `${first.value}~${(await service.getCurrentToken('s1')).value}`;
  };
  const inTime = await pairAt(24); // 09:05 + 20 min = 09:25
  assert.equal((await service.validateToken(inTime)).id, 's1');
  const late = await pairAt(26);
  await assert.rejects(service.validateToken(late), { name: 'InvalidTokenError', reason: 'SCAN_CLOSED' });
});

// ---------- second check ----------

test('second check: a random moment is chosen at opening, only for levels that have it', async () => {
  const strict = setupService({ level: 'STRICT' });
  strict.repository.addSession();
  const session = await strict.service.openSession('s1', 'p1');
  // 85 minutes are left at 09:05; the test's "random" picks the earliest, 35 % of them.
  assert.deepEqual(session.secondCheckAt, secondsAfter(T0, 85 * 60 * 0.35));

  const standard = setupService({ level: 'STANDARD' });
  standard.repository.addSession();
  assert.equal((await standard.service.openSession('s1', 'p1')).secondCheckAt, null);

  const short = setupService({ level: 'STRICT' });
  short.repository.addSession({ endTime: secondsAfter(T0, 8 * 60) });
  assert.equal((await short.service.openSession('s1', 'p1')).secondCheckAt, null);
});

test('second check: the professor starts it early, students are confirmed once, and it ends after 3 min', async () => {
  const events = new RecordingPublisher();
  const { service, repository, clock } = setupService({ level: 'STRICT', events });
  repository.addSession();
  await service.openSession('s1', 'p1');
  assert.equal(await service.confirmSecondCheck('s1', 'st1'), false); // not running yet

  await assert.rejects(service.startSecondCheck('s1', 'p2'), { name: 'ForbiddenError' });
  const started = await service.startSecondCheck('s1', 'p1');
  assert.equal(started.secondCheckAt, T0);
  await assert.rejects(service.startSecondCheck('s1', 'p1'), { name: 'InvalidStateError' });
  assert.equal(events.events.at(-1).data.secondCheckAt, T0);

  assert.equal(await service.confirmSecondCheck('s1', 'st1'), true);
  assert.equal(await service.confirmSecondCheck('s1', 'st1'), true);
  assert.deepEqual(await service.getSecondCheck('s1', 'p1'), { studentIds: ['st1'] });
  assert.deepEqual(events.events.at(-1), { topic: 'session:s1', type: 'second-check', data: { studentId: 'st1' } });

  clock.now = secondsAfter(T0, 3 * 60 + 1);
  assert.equal(await service.confirmSecondCheck('s1', 'st2'), false);
});

test('second check: a level without it cannot start one', async () => {
  const { service } = await openedService();
  await assert.rejects(service.startSecondCheck('s1', 'p1'), { name: 'InvalidStateError' });
});

test('exit scan: the code stays valid after the entry window, so attendance can note who leaves', async () => {
  for (const [checkOut, accepted] of [[true, true], [false, false]]) {
    const { service, repository, clock } = setupService({ level: 'STRICT', overrides: { secondCheck: false, twoCodes: false, checkOut } });
    repository.addSession();
    await service.openSession('s1', 'p1');
    clock.now = secondsAfter(START, 60 * 60);
    const { value } = await service.getCurrentToken('s1');
    const result = await service.validateToken(value).then(() => true, (err) => err.reason);
    assert.equal(result, accepted || 'SCAN_CLOSED');
  }
});

test('second check: the code stays valid after the scan window while it runs', async () => {
  // The random moment is picked late, so the professor can start the check first.
  const { service, repository, clock } = setupService({ level: 'STRICT', random: (_min, max) => max });
  repository.addSession();
  await service.openSession('s1', 'p1');
  clock.now = secondsAfter(T0, 40 * 60);
  await service.startSecondCheck('s1', 'p1');
  const first = await service.getCurrentToken('s1');
  clock.now = secondsAfter(clock.now, 5.25);
  const second = await service.getCurrentToken('s1');
  assert.equal((await service.validateToken(`${first.value}~${second.value}`)).id, 's1');
});

// ---------- scanning rules of a course ----------

test('course rules: listed for the professor, saved by them or an admin, audited, applied next time', async () => {
  const entries = [];
  const repository = new FakeSessionsRepository();
  const service = new SessionsService({
    repository,
    tokenFactory: new QrTokenFactory(SECRET, () => T0),
    audit: { record: async (entry) => entries.push(entry) },
    now: () => T0,
  });
  repository.securities.get('k1').security = null;
  assert.deepEqual(await service.getCourseSecurities('p1'), [
    { courseId: 'k1', courseCode: 'DEV101', courseName: 'Lënda testuese', level: 'STANDARD', overrides: {}, lateAfterMinutes: 15, locationRequired: false, maxAbsences: 3, absenceLimit: 'COURSE', ownMaxAbsences: null },
  ]);
  assert.deepEqual(await service.getCourseSecurities('p2'), []);

  const saved = await service.saveCourseSecurity(PROFESSOR, 'k1', { level: 'STRICT', overrides: { codeSeconds: 10 } });
  assert.deepEqual(saved, { courseId: 'k1', level: 'STRICT', overrides: { codeSeconds: 10 } });
  await service.saveCourseSecurity(ADMIN, 'k1', { level: 'RELAXED' });
  assert.deepEqual(repository.securities.get('k1').security, { level: 'RELAXED', overrides: {} });
  assert.deepEqual(entries.map((e) => [e.action, e.entityType, e.entityId]), [
    ['session.security.save', 'Course', 'k1'],
    ['session.security.save', 'Course', 'k1'],
  ]);

  await assert.rejects(service.saveCourseSecurity({ id: 'p2', role: 'PROFESSOR' }, 'k1', { level: 'RELAXED' }), { name: 'ForbiddenError' });
  await assert.rejects(service.saveCourseSecurity(PROFESSOR, 'none', { level: 'RELAXED' }), { name: 'NotFoundError' });
});

test('scanning rules: two professors of one course do not overwrite each other', async () => {
  const { service, repository } = setupService();
  repository.securities.get('k1').professors.push({ id: 'p2' });
  await service.saveCourseSecurity({ id: 'p2', role: 'PROFESSOR' }, 'k1', { level: 'STRICT' });
  assert.equal((await service.getCourseSecurities('p1'))[0].level, 'RELAXED');
  assert.equal((await service.getCourseSecurities('p2'))[0].level, 'STRICT');

  await service.saveCourseSecurity(ADMIN, 'k1', { level: 'STANDARD' }); // the admin sets it for both
  assert.equal((await service.getCourseSecurities('p1'))[0].level, 'STANDARD');
  assert.equal((await service.getCourseSecurities('p2'))[0].level, 'STANDARD');
});
