/* global fetch */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { SpotCheckPicker } from '../src/business/attendance/SpotCheckPicker.js';
import { SpotCheckService } from '../src/business/attendance/SpotCheckService.js';
import { SecurityPolicyFactory } from '../src/business/sessions/SecurityPolicyFactory.js';
import { AuthGuard } from '../src/common/auth/auth-guard.js';
import { createToken } from '../src/common/auth/token.js';
import { ForbiddenError } from '../src/common/errors/domain-errors.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { SpotCheckController } from '../src/presentation/attendance/SpotCheckController.js';
import { SpotCheckRoutes } from '../src/presentation/attendance/SpotCheckRoutes.js';

const NOW = new Date('2026-12-24T10:20:00Z');
const PROFESSOR = { id: 'p1', ip: '10.0.0.1' };
const record = (id, fields = {}) => ({
  id, sessionId: 'c1', studentId: `s-${id}`, status: 'PRESENT', method: 'QR', riskScore: 0, leftAt: null, calledAt: null,
  student: { firstName: id, lastName: 'Test' }, ...fields,
});

function setup({ status = 'OPEN', spotCheck = true, records = ['a', 'b', 'c', 'd'].map((id) => record(id)) } = {}) {
  const entries = [];
  const changes = [];
  const byId = (id) => records.find((r) => r.id === id);
  const service = new SpotCheckService({
    repository: {
      async saveCalled(id, calledAt) {
        const found = byId(id);
        if (!['PRESENT', 'LATE'].includes(found.status)) return false;
        found.calledAt = calledAt;
        return true;
      },
    },
    attendance: {
      async getRecord(id) { return byId(id); },
      async getSessionRecords() { return records; },
      async changeStatus(...args) { changes.push(args); byId(args[0]).status = args[1]; },
    },
    sessions: {
      async getOwnSession(id, professorId) {
        if (professorId !== 'p1') throw new ForbiddenError('Nuk jeni profesori i kësaj seance.');
        return { id, status, security: { spotCheck } };
      },
    },
    audit: { async record(entry) { entries.push(entry); } },
    picker: new SpotCheckPicker(() => 0),
    now: () => NOW,
  });
  return { service, records, entries, changes };
}

test('picker: only students who scanned, are there, have not left and have not answered', () => {
  const records = [
    record('here'), record('late', { status: 'LATE' }), record('absent', { status: 'ABSENT' }),
    record('excused', { status: 'EXCUSED' }), record('by-hand', { method: 'MANUAL' }),
    record('left', { leftAt: NOW }), record('answered', { calledAt: NOW }),
  ];
  const picked = new SpotCheckPicker().pick(records, 10).map((r) => r.id);
  assert.deepEqual(picked.sort(), ['here', 'late']);
  assert.deepEqual(new SpotCheckPicker().pick([], 3), []);
});

test('picker: at most `size` names, each once, whatever the random numbers are', () => {
  const records = Array.from({ length: 10 }, (_, i) => record(`r${i}`, { riskScore: (i % 5) * 10 }));
  for (const value of [0, 0.3, 0.999999999, 1]) {
    const ids = new SpotCheckPicker(() => value).pick(records, 3).map((r) => r.id);
    assert.equal(new Set(ids).size, 3);
  }
  assert.equal(records.length, 10, 'the list itself is not changed');
});

test('picker: 40 risk points make a name five times as likely', () => {
  const records = [record('normal'), record('risky', { riskScore: 40 })]; // chances 1 : 5
  const first = (value) => new SpotCheckPicker(() => value).pick(records, 1)[0].id;
  assert.deepEqual([first(0.16), first(0.17), first(0.99)], ['normal', 'risky', 'risky']);
});

test('name check: three names, without risk points; the pick is audited', async () => {
  const { service, entries } = setup();
  const names = await service.pick('c1', PROFESSOR);
  assert.deepEqual(names[0], { recordId: 'a', student: { firstName: 'a', lastName: 'Test' } });
  assert.equal(names.length, 3);
  assert.deepEqual(entries, [{
    action: 'attendance.spot_check', actorId: 'p1', entityType: 'ClassSession', entityId: 'c1',
    details: { studentIds: ['s-a', 's-b', 's-c'] }, ip: '10.0.0.1',
  }]);
});

test('name check: who answers is not picked again; who does not is ABSENT with a note', async () => {
  const { service, records, changes, entries } = setup();
  await service.answer('a', true, PROFESSOR);
  assert.equal(records[0].calledAt, NOW);
  assert.equal(entries[0].details.answered, true);
  await service.answer('b', false, PROFESSOR);
  assert.deepEqual(changes, [['b', 'ABSENT', 'Kontroll me emra: nuk u përgjigj.', PROFESSOR]]);
  assert.deepEqual((await service.pick('c1', PROFESSOR)).map((n) => n.recordId), ['c', 'd']);
  // Marked absent in another window in the meantime: "here" must not be accepted silently.
  await assert.rejects(service.answer('b', true, PROFESSOR), { name: 'InvalidStateError' });
});

test('name check: refused for another professor, a closed session or rules without it', async () => {
  for (const [options, actor, name] of [
    [{}, { id: 'p2' }, 'ForbiddenError'],
    [{ status: 'CLOSED' }, PROFESSOR, 'InvalidStateError'],
    [{ spotCheck: false }, PROFESSOR, 'InvalidStateError'],
  ]) {
    const { service, records, changes } = setup(options);
    await assert.rejects(service.pick('c1', actor), { name });
    await assert.rejects(service.answer('a', true, actor), { name });
    await assert.rejects(service.answer('a', false, actor), { name });
    assert.deepEqual([records[0].calledAt, changes], [null, []]);
  }
});

test('the levels: the name check is on for Strict only, the exit scan nowhere; both can be switched on', () => {
  const factory = new SecurityPolicyFactory();
  const values = ['RELAXED', 'STANDARD', 'STRICT'].map((level) => {
    const { spotCheck, checkOut } = factory.create({ level }, { lateAfterMinutes: 15 });
    return [spotCheck, checkOut];
  });
  assert.deepEqual(values, [[false, false], [false, false], [true, false]]);
  const both = { spotCheck: true, checkOut: true };
  assert.deepEqual(factory.cleanOverrides('STANDARD', both), both);
});

test('name check over HTTP: the professor 200 and 204, a student 403, a bad body 400', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/attendance', SpotCheckRoutes.create(new SpotCheckController(setup().service, AuthGuard), AuthGuard));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const post = async (user, path, body) => {
    const response = await fetch(`http://localhost:${server.address().port}/api/attendance${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${createToken(user)}` },
      body: body && JSON.stringify(body),
    });
    return response.status;
  };
  try {
    const professor = { id: 'p1', role: 'PROFESSOR' };
    assert.equal(await post(professor, '/sessions/c1/spot-check'), 200);
    assert.equal(await post(professor, '/records/a/spot-check', { answered: true }), 204);
    assert.equal(await post(professor, '/records/a/spot-check', { answered: 'po' }), 400);
    assert.equal(await post({ id: 's1', role: 'STUDENT' }, '/sessions/c1/spot-check'), 403);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
