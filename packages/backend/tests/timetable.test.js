import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionStatus } from '@attendly/shared';
import { QrTokenFactory } from '../src/business/sessions/QrTokenFactory.js';
import { SessionsService } from '../src/business/sessions/SessionsService.js';
import { TimetableSessionFactory } from '../src/business/sessions/TimetableSessionFactory.js';

// The automatic timetable and moved lessons, with an in-memory repository.

const ADMIN = { id: 'admin1', role: 'ADMIN' };
const day = (iso) => new Date(`${iso}T00:00:00Z`);
const asGroups = (ids = []) => ids.map((id) => ({ group: { id, name: id.toUpperCase() } }));

/** Twelve teaching weeks from Monday 5 October 2026 (to 27 December); the semester lasts until the end of January. */
const semester = () => ({
  id: 'sem1',
  name: 'Test',
  startDate: day('2026-10-05'),
  endDate: day('2027-01-31'),
  teachingWeeks: 12,
  holidays: [],
});

/** k1 is taught by p1 to g1, k2 by p2 to g2, k3 by p2 to g1. Rooms A1 (r1) and B2 (r2). */
class FakeRepository {
  semester = semester();
  sessions = [];
  slots = [];
  moves = [];
  rooms = { r1: 'A1', r2: 'B2', r3: 'C3' };
  courses = Object.fromEntries(
    [['k1', 'p1', 'g1'], ['k2', 'p2', 'g2'], ['k3', 'p2', 'g1']].map(([id, professorId, groupId]) => [
      id,
      { id, code: id.toUpperCase(), name: id, semesterId: 'sem1', lateAfterMinutes: 15, professors: [{ id: professorId }], groups: asGroups([groupId]) },
    ]),
  );
  #id = 0;

  async findSemester() { return this.semester; }
  async findCourse(id) { return this.courses[id]; }
  async findRoom(id) { return this.rooms[id] ? { id, name: this.rooms[id] } : null; }
  #slot(slot) {
    return {
      ...slot,
      course: this.courses[slot.courseId],
      professor: { firstName: 'P', lastName: slot.professorId, title: null },
      room: { name: this.rooms[slot.roomId] },
      groups: asGroups(slot.groupIds),
      moves: this.moves.filter((m) => m.slotId === slot.id).map((m) => ({
        ...m,
        room: { name: this.rooms[m.roomId] },
        _count: { sessions: this.sessions.filter((s) => s.moveId === m.id && s.status === 'SCHEDULED').length },
      })),
    };
  }
  async findSlots() { return this.slots.map((s) => this.#slot(s)); }
  async findSlot(id) { return (await this.findSlots()).find((s) => s.id === id) ?? null; }
  async findSlotsOnWeekday(_semesterId, weekday) { return (await this.findSlots()).filter((s) => s.weekday === weekday); }
  async createSlot(data) {
    this.slots.push({ id: `slot${++this.#id}`, ...data });
    return this.#slot(this.slots.at(-1));
  }
  async updateSlot(id, data) {
    Object.assign(this.slots.find((s) => s.id === id), data);
    return this.findSlot(id);
  }
  async createMove(data) {
    this.moves.push({ id: `move${++this.#id}`, ...data });
    return this.moves.at(-1);
  }
  async endOpenMoves(slotId, week, weekBefore) {
    this.moves = this.moves.filter((m) => m.slotId !== slotId || m.lastWeek || m.firstWeek < week);
    for (const m of this.moves) if (m.slotId === slotId) m.lastWeek ??= weekBefore;
  }
  async findSessionsOfSlots(ids, from) { return this.sessions.filter((s) => ids.includes(s.timetableSlotId) && s.originalDate >= from); }
  async findActiveBetween(from, to) {
    return this.sessions
      .filter((s) => s.date >= from && s.date <= to && ['SCHEDULED', 'OPEN'].includes(s.status))
      .map((s) => ({ ...s, course: this.courses[s.courseId], room: { name: this.rooms[s.roomId] } }));
  }
  async findActiveOnDate(date) { return this.findActiveBetween(date, date); }
  async findBetween({ from, to }) {
    const slots = await this.findSlots();
    return this.sessions
      .filter((s) => s.date >= from && s.date <= to)
      .map((s) => ({ ...s, timetableSlot: slots.find((slot) => slot.id === s.timetableSlotId) }));
  }
  async createSession({ groupIds, ...data }) {
    this.sessions.push({ id: `s${++this.#id}`, status: 'SCHEDULED', ...data, groups: asGroups(groupIds) });
    return this.sessions.at(-1);
  }
  async applyTimetable({ create, update, removeIds }) {
    this.sessions = this.sessions.filter((s) => !removeIds.includes(s.id));
    for (const { id, groupIds, ...data } of update) Object.assign(this.sessions.find((s) => s.id === id), data, { groups: asGroups(groupIds) });
    for (const data of create) {
      const key = (s) => `${s.timetableSlotId} ${s.originalDate?.getTime()}`;
      assert.ok(!this.sessions.some((s) => key(s) === key(data)), 'the same session twice');
      await this.createSession(data);
    }
    return { created: create.length, changed: update.length, removed: removeIds.length };
  }
}

/** `today` is 1 October 2026 (before the semester) unless a test moves it. */
function setup() {
  const clock = { now: new Date(2026, 9, 1, 8, 0) };
  const repository = new FakeRepository();
  const service = new SessionsService({
    repository,
    tokenFactory: new QrTokenFactory('a-long-enough-secret-for-the-tests-only', () => clock.now),
    now: () => clock.now,
  });
  const moved = [];
  service.addLessonMovedListener({ onLessonMoved: (move) => moved.push(move) });
  return { service, repository, clock, moved };
}

const MONDAY = { courseId: 'k1', professorId: 'p1', roomId: 'r1', groupIds: ['g1'], weekday: 1, startTime: '10:00', endTime: '11:30' };
const OTHER = { courseId: 'k2', professorId: 'p2', roomId: 'r2', groupIds: ['g2'], weekday: 5, startTime: '12:00', endTime: '13:30' };
/** To Friday 12:00 in room C3. */
const TO_FRIDAY = { weekday: 5, startTime: '12:00', endTime: '13:30', roomId: 'r3' };
const save = (service, data, slotId = null) => service.saveTimetableSlot(ADMIN, slotId, 'sem1', data);
/** "2026-10-05 10:00 r1" of every session of the slot, by date. */
const times = (repository, slotId) =>
  repository.sessions
    .filter((s) => s.timetableSlotId === slotId)
    .sort((a, b) => a.date - b.date)
    .map((s) => `${TimetableSessionFactory.dayKey(s.date)} ${TimetableSessionFactory.timeOf(s.startTime)} ${s.roomId}`);

// ---------- the automatic timetable ----------

test('a new Monday lesson gets 12 sessions at once, although the semester lasts longer', async () => {
  const { service, repository } = setup();
  const { id, sessions } = await save(service, MONDAY);
  assert.deepEqual(sessions, { created: 12, changed: 0, removed: 0 });
  const all = times(repository, id);
  assert.deepEqual([all.length, all[0], all.at(-1)], [12, '2026-10-05 10:00 r1', '2026-12-21 10:00 r1']);
});

test('every weekday comes 12 times, also when the semester starts in the middle of a week', () => {
  const thursday = { ...semester(), startDate: day('2026-10-01') };
  for (let weekday = 1; weekday <= 7; weekday++) {
    const slot = { ...MONDAY, id: 'slot', weekday, lateAfterMinutes: 15 };
    assert.equal(new TimetableSessionFactory().create(thursday, [slot], day('2026-01-01')).length, 12);
  }
});

test('holidays are skipped and not made up for at the end', async () => {
  const { service, repository } = setup();
  repository.semester.holidays = [day('2026-10-12'), day('2026-12-21')];
  const { id } = await save(service, MONDAY);
  const all = times(repository, id);
  assert.deepEqual([all.length, all.at(-1)], [10, '2026-12-14 10:00 r1']);
});

test('a lesson added in the middle of the semester gets no sessions in the past', async () => {
  const { service, repository, clock } = setup();
  clock.now = new Date(2026, 11, 7, 12, 0); // Monday 7 December, after the lesson
  const { id } = await save(service, MONDAY);
  assert.deepEqual(times(repository, id), ['2026-12-14 10:00 r1', '2026-12-21 10:00 r1']);
});

test('a changed lesson changes its future sessions in place; opened, closed and cancelled ones stay', async () => {
  const { service, repository, clock } = setup();
  const { id } = await save(service, MONDAY);
  repository.sessions[0].status = SessionStatus.CLOSED;
  repository.sessions[1].status = SessionStatus.CANCELLED;
  const ids = repository.sessions.map((s) => s.id);
  clock.now = new Date(2026, 9, 6, 8, 0); // Tuesday of the first week

  await save(service, { ...MONDAY, weekday: 3, startTime: '14:00', endTime: '15:00' }, id);
  const all = times(repository, id);
  assert.deepEqual(all.slice(0, 3), ['2026-10-05 10:00 r1', '2026-10-12 10:00 r1', '2026-10-21 14:00 r1']);
  assert.equal(all.length, 12); // no second session in the weeks of the first two
  assert.deepEqual(repository.sessions.map((s) => s.id), ids);
});

test('the dates of the semester: missing sessions are created, those outside deleted, the others left alone', async () => {
  const { service, repository } = setup();
  const { id } = await save(service, MONDAY);
  const extended = new Date(2026, 9, 5, 12, 0);
  repository.sessions[0].endTime = extended;

  repository.semester.teachingWeeks = 10;
  repository.semester.holidays = [day('2026-10-12')];
  assert.deepEqual(await service.updateSemesterSessions(ADMIN, 'sem1'), { created: 0, removed: 3 });
  repository.semester.holidays = [];
  assert.deepEqual(await service.updateSemesterSessions(ADMIN, 'sem1'), { created: 1, removed: 0 });
  assert.equal(times(repository, id).length, 10);
  assert.equal(repository.sessions[0].endTime, extended);
});

test('a longer semester is refused before it is saved if a new session clashes with a one-off session', async () => {
  const { service, repository } = setup();
  await save(service, MONDAY);
  const oneOff = { courseId: 'k2', professorId: 'p2', roomId: 'r1', groupIds: ['g2'], date: '2026-12-28', startTime: '11:00', endTime: '12:00' };
  await service.createSession(ADMIN, oneOff);
  await assert.rejects(service.checkSemesterCalendar({ ...repository.semester, teachingWeeks: 13 }), {
    name: 'InvalidStateError',
    message: 'Salla A1 është e zënë më 28.12.2026, 11:00–12:00 (K2).',
  });
  await service.checkSemesterCalendar({ ...repository.semester, holidays: [day('2026-12-21')] });
});

test('a new lesson is compared with the one-off sessions of its days too, and nothing is saved', async () => {
  const { service, repository } = setup();
  await service.createSession(ADMIN, { ...OTHER, roomId: 'r1', date: '2026-10-19', startTime: '11:00', endTime: '12:00' });
  await assert.rejects(save(service, MONDAY), { message: /Salla A1 është e zënë më 19\.10\.2026/ });
  assert.equal(repository.slots.length, 0);
  assert.equal(repository.sessions.length, 1);
});

// ---------- moving a lesson ----------

test('moved for one week, then the timetable is updated again: one moved session, no duplicate, normal the week after', async () => {
  const { service, repository, moved } = setup();
  const { id } = await save(service, MONDAY);
  const result = await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-14', weeks: 1 });
  assert.deepEqual([result.movedSessions, result.onHolidays, result.moves.length], [1, 0, 1]);

  await service.updateSemesterSessions(ADMIN, 'sem1');
  await save(service, MONDAY, id);
  const all = times(repository, id);
  assert.equal(all.length, 12);
  assert.deepEqual(all.slice(0, 3), ['2026-10-05 10:00 r1', '2026-10-16 12:00 r3', '2026-10-19 10:00 r1']);

  const [session] = await service.listSessions({ from: day('2026-10-16'), to: day('2026-10-16') });
  assert.deepEqual(session.movedFrom, { date: day('2026-10-12'), weekday: 1, startTime: '10:00', endTime: '11:30', roomName: 'A1' });
  assert.equal((await service.listSessions({ from: day('2026-10-05'), to: day('2026-10-05') }))[0].movedFrom, null);

  assert.deepEqual(moved, [
    {
      courseId: 'k1',
      courseCode: 'K1',
      professorId: 'p1',
      groupIds: ['g1'],
      from: { weekday: 1, startTime: '10:00', endTime: '11:30', roomName: 'A1' },
      to: { weekday: 5, startTime: '12:00', endTime: '13:30', roomName: 'C3' },
      firstWeek: day('2026-10-12'),
      lastWeek: day('2026-10-12'),
    },
  ]);
});

test('moved for several weeks: back at the normal time afterwards, and told about once', async () => {
  const { service, repository, moved } = setup();
  const { id } = await save(service, MONDAY);
  await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-05', weeks: 3 });
  assert.deepEqual(times(repository, id).slice(2, 4), ['2026-10-23 12:00 r3', '2026-10-26 10:00 r1']);
  assert.equal(moved.length, 1);
});

test('moved for the rest of the semester: past sessions unchanged, all later ones moved', async () => {
  const { service, repository, clock } = setup();
  const { id } = await save(service, MONDAY);
  repository.sessions[0].status = SessionStatus.CLOSED;
  clock.now = new Date(2026, 9, 13, 8, 0); // Tuesday of the second week; Monday's session was never opened
  await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-13', weeks: null });
  const all = times(repository, id);
  assert.deepEqual(all.slice(0, 3), ['2026-10-05 10:00 r1', '2026-10-12 10:00 r1', '2026-10-23 12:00 r3']);
  assert.equal(all.length, 12);
  assert.ok(all.slice(2).every((time) => time.endsWith('12:00 r3')));
});

test('a move is refused if the room, the professor or a group is busy, with what and when; nothing is saved', async () => {
  const { service, repository, moved } = setup();
  const { id } = await save(service, MONDAY);
  await save(service, OTHER);
  const before = JSON.stringify([repository.sessions, repository.moves]);
  const move = (change) => service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-05', weeks: 1, ...change });
  await assert.rejects(move({ roomId: 'r2' }), { name: 'InvalidStateError', message: 'Salla B2 është e zënë më 09.10.2026, 12:00–13:30 (K2).' });

  await service.createSession(ADMIN, { courseId: 'k3', professorId: 'p2', roomId: 'r1', groupIds: ['g1'], date: '2026-10-08', startTime: '12:00', endTime: '13:00' });
  await assert.rejects(move({ weekday: 4 }), { message: /Grupi G1 ka orë tjetër më 08\.10\.2026, 12:00–13:00 \(K3\)/ });
  repository.sessions.pop();
  assert.equal(JSON.stringify([repository.sessions, repository.moves]), before);
  assert.equal(moved.length, 0);

  // k3 belongs to p2, who is busy on Friday; a cancelled session takes no room.
  const third = await save(service, { ...MONDAY, courseId: 'k3', professorId: 'p2', roomId: 'r3', weekday: 2 });
  const friday = { ...TO_FRIDAY, from: '2026-10-05', weeks: 1 };
  await assert.rejects(service.moveTimetableSlot(ADMIN, third.id, friday), { message: /Profesori ka orë tjetër më 09\.10\.2026/ });
  repository.sessions.find((s) => s.courseId === 'k2').status = SessionStatus.CANCELLED;
  await service.moveTimetableSlot(ADMIN, third.id, { ...friday, roomId: 'r2' });
});

test('a lesson can take the place of one that moved away for the rest of the semester', async () => {
  const { service, repository } = setup();
  const { id } = await save(service, MONDAY);
  const same = { ...OTHER, weekday: 1, startTime: '10:00', endTime: '11:30', roomId: 'r1' };
  await assert.rejects(save(service, same), { message: /Salla A1/ });
  await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-05', weeks: null });
  assert.equal((await save(service, same)).sessions.created, 12);
  // and the first one cannot go back there
  await assert.rejects(service.moveTimetableSlot(ADMIN, id, { ...MONDAY, from: '2026-10-05', weeks: 1 }), { message: /Salla A1/ });
  assert.equal(repository.sessions.length, 24);
});

test('moving back to the normal time undoes a move, and the newest move counts', async () => {
  const { service, repository } = setup();
  const { id } = await save(service, MONDAY);
  await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-05', weeks: null });
  await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, weekday: 4, from: '2026-10-12', weeks: 1 });
  assert.deepEqual(times(repository, id).slice(0, 3), ['2026-10-09 12:00 r3', '2026-10-15 12:00 r3', '2026-10-23 12:00 r3']);
  const back = await service.moveTimetableSlot(ADMIN, id, { ...MONDAY, from: '2026-10-05', weeks: null });
  assert.deepEqual(back.moves, []); // nothing is shown as moved any more
  assert.ok(times(repository, id).every((time) => time.endsWith('10:00 r1')));
  assert.ok(repository.sessions.every((s) => s.moveId === null));
});

test('a new normal time ends a move without an end, and keeps a temporary one', async () => {
  const { service, repository } = setup();
  const { id } = await save(service, MONDAY);
  await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-05', weeks: null });
  await service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, weekday: 4, from: '2026-10-12', weeks: 1 });
  await save(service, { ...MONDAY, weekday: 2 }, id);
  assert.deepEqual(times(repository, id).slice(0, 3), ['2026-10-06 10:00 r1', '2026-10-15 12:00 r3', '2026-10-20 10:00 r1']);
});

test('a move with nothing to move, in the past, or onto a holiday is refused', async () => {
  const { service, repository, clock } = setup();
  const { id } = await save(service, MONDAY);
  const move = (data) => service.moveTimetableSlot(ADMIN, id, { ...TO_FRIDAY, from: '2026-10-05', weeks: 1, ...data });
  await assert.rejects(move({ ...MONDAY }), { name: 'InvalidStateError' }); // the time it already has
  await assert.rejects(move({ from: '2027-01-11' }), { name: 'InvalidStateError' }); // after the last week
  await assert.rejects(move({ from: '2026-09-21' }), { name: 'InvalidInputError' });
  await assert.rejects(move({ weeks: 0 }), { name: 'InvalidInputError' });
  await assert.rejects(move({ roomId: 'nowhere' }), { name: 'NotFoundError' });
  await assert.rejects(service.moveTimetableSlot(ADMIN, 'none', { ...TO_FRIDAY, from: '2026-10-05', weeks: 1 }), { name: 'NotFoundError' });

  repository.semester.holidays = [day('2026-10-16')];
  await assert.rejects(move({ from: '2026-10-12' }), { name: 'InvalidStateError' });
  const several = await move({ weeks: 3 });
  assert.deepEqual([several.movedSessions, several.onHolidays], [2, 1]);

  clock.now = new Date(2026, 9, 26, 8, 0); // Monday morning; the new time would be last night
  await assert.rejects(move({ weekday: 1, startTime: '06:00', endTime: '07:00', from: '2026-10-26' }), { name: 'InvalidInputError' });
  assert.equal(repository.moves.length, 1);
});
