import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NotificationService } from '../src/business/notifications/NotificationService.js';

class FakeRepository {
  rows = [];
  users = new Map([
    ['u1', { id: 'u1', email: 'u1@x.net', emailNotifications: true }],
    ['u2', { id: 'u2', email: 'u2@x.net', emailNotifications: false }],
    ['u3', { id: 'u3', email: 'u3@x.net', emailNotifications: true }],
  ]);
  enrolled = ['u1', 'u2'];
  homeGroups = { u1: 'g1', u2: 'g2' }; // u3 has none

  async createMany(rows) {
    this.rows.push(...rows.map((r, i) => ({ id: `n${this.rows.length + i + 1}`, readAt: null, ...r })));
    return rows.length;
  }
  async findForUser(userId, take) { return this.rows.filter((r) => r.userId === userId).slice(0, take); }
  async countUnread(userId) { return this.rows.filter((r) => r.userId === userId && !r.readAt).length; }
  async markRead(id, userId, at) {
    const row = this.rows.find((r) => r.id === id && r.userId === userId);
    if (row) row.readAt ??= at;
    return Boolean(row);
  }
  async markAllRead(userId, at) { for (const r of this.rows) if (r.userId === userId) r.readAt ??= at; }
  async findEmailRecipients(ids) { return ids.map((id) => this.users.get(id)).filter((u) => u?.emailNotifications); }
  async getEmailPreference(id) { return this.users.get(id).emailNotifications; }
  async setEmailPreference(id, enabled) { this.users.get(id).emailNotifications = enabled; }
  async findEnrolledStudentIds(_courseId, groupIds) {
    return this.enrolled.filter((id) => groupIds.length === 0 || groupIds.includes(this.homeGroups[id]));
  }
}

function setup() {
  const repository = new FakeRepository();
  const emails = [];
  const emailSender = { async send(message) { emails.push(message); } };
  const service = new NotificationService({ repository, emailSender, publicUrl: 'http://app.test', now: () => new Date(1000) });
  return { service, repository, emails, emailSender };
}

const MESSAGE = { type: 'JUSTIFICATION_APPROVED', title: 'Arsyetimi u pranua', body: 'Mungesa u arsyetua.', link: 'justifications' };

test('notify: one row per distinct user; email only to those who want it', async () => {
  const { service, repository, emails } = setup();
  assert.equal(await service.notify(['u1', 'u2', 'u1', null], MESSAGE), 2);
  assert.deepEqual(repository.rows.map((r) => r.userId), ['u1', 'u2']);
  assert.deepEqual(emails.map((e) => e.to), ['u1@x.net']);
  assert.equal(emails[0].subject, 'Attendly: Arsyetimi u pranua');
  assert.match(emails[0].text, /http:\/\/app\.test/);
  assert.equal(await service.notify([], MESSAGE), 0);
});

test('a failing email is logged and does not fail notify', async (t) => {
  const { service, repository, emailSender } = setup();
  emailSender.send = async () => { throw new Error('smtp down'); };
  const logged = t.mock.method(globalThis.console, 'error', () => {});
  assert.equal(await service.notify(['u1', 'u3'], MESSAGE), 2);
  assert.equal(repository.rows.length, 2);
  assert.equal(logged.mock.callCount(), 2);
});

test('list, read one (only own), read all, unread count', async () => {
  const { service } = setup();
  await service.notify(['u1'], MESSAGE);
  await service.notify(['u1'], MESSAGE);
  assert.equal((await service.list('u1')).unread, 2);
  await service.markRead('u1', 'n1');
  assert.equal((await service.list('u1')).unread, 1);
  await assert.rejects(service.markRead('u2', 'n2'), { name: 'NotFoundError' });
  await service.markAllRead('u1');
  const { unread, items, emailNotifications } = await service.list('u1');
  assert.deepEqual([unread, items.length, emailNotifications], [0, 2, true]);
});

test('the user can turn emails off', async () => {
  const { service, emails } = setup();
  assert.deepEqual(await service.setEmailNotifications('u1', false), { emailNotifications: false });
  await service.notify(['u1'], MESSAGE);
  assert.equal(emails.length, 0);
});

const CANCELLED = {
  courseId: 'k1',
  courseCode: 'DEV101',
  date: new Date('2026-12-21T00:00:00Z'),
  startTime: new Date(2026, 11, 21, 10, 0),
  room: { name: 'A1' },
  groups: [],
  cancelReason: 'Profesori është i sëmurë',
};

test('a moved lesson: the professor and the students of its groups get the old and the new time once', async () => {
  const { service, repository } = setup();
  const monday = (iso) => new Date(`${iso}T00:00:00Z`);
  const move = {
    courseId: 'k1',
    courseCode: 'DEV101',
    professorId: 'u3',
    groupIds: ['g1'],
    from: { weekday: 1, startTime: '10:00', endTime: '11:30', roomName: 'A1' },
    to: { weekday: 5, startTime: '12:00', endTime: '13:30', roomName: 'B2' },
    firstWeek: monday('2027-01-04'),
    lastWeek: monday('2027-01-11'),
  };
  await service.onLessonMoved(move);
  assert.deepEqual(repository.rows.map((r) => [r.userId, r.type, r.link]), [['u3', 'LESSON_MOVED', 'sessions'], ['u1', 'LESSON_MOVED', 'attendance']]);
  assert.equal(
    repository.rows[0].body,
    'Koha e vjetër: E hënë 10:00–11:30, salla A1. Koha e re: E premte 12:00–13:30, salla B2. ' +
      'Vlen nga 04.01.2027 deri më 17.01.2027; pastaj ora kthehet në kohën e zakonshme.',
  );
  await service.onLessonMoved({ ...move, lastWeek: null });
  assert.match(repository.rows.at(-1).body, /deri në fund të semestrit/);
});

test('a cancelled session with groups → only the students of those groups', async () => {
  const { service, repository, emails } = setup();
  repository.enrolled = ['u1', 'u2', 'u3'];
  await service.onSessionCancelled({ ...CANCELLED, groups: [{ id: 'g1', name: 'G1a', direction: null }] });
  assert.deepEqual(repository.rows.map((r) => r.userId), ['u1']);
  assert.deepEqual(emails.map((e) => e.to), ['u1@x.net']);
});

test('a cancelled session without groups → every enrolled student, with date, time, room and reason', async () => {
  const { service, repository } = setup();
  await service.onSessionCancelled(CANCELLED);
  assert.deepEqual(repository.rows.map((r) => r.userId), ['u1', 'u2']);
  assert.equal(repository.rows[0].type, 'SESSION_CANCELLED');
  assert.equal(repository.rows[0].title, 'DEV101: seanca u anulua');
  assert.equal(repository.rows[0].body, 'Seanca e 21.12.2026 në ora 10:00 (salla A1) nuk do të mbahet. Arsyeja: Profesori është i sëmurë');
});
