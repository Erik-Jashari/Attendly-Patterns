import assert from 'node:assert/strict';
import { test } from 'node:test';
/* global fetch */
import { HeadcountResult, compareHeadcount } from '@attendly/shared';
import express from 'express';
import { HeadcountService } from '../src/business/reports/HeadcountService.js';
import { SecurityPolicyFactory } from '../src/business/sessions/SecurityPolicyFactory.js';
import { createToken } from '../src/common/auth/token.js';
import { ForbiddenError } from '../src/common/errors/domain-errors.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { HeadcountController } from '../src/presentation/reports/HeadcountController.js';
import { ReportsController } from '../src/presentation/reports/ReportsController.js';
import { ReportsRoutes } from '../src/presentation/reports/ReportsRoutes.js';

const NOW = new Date('2026-12-24T10:20:00Z');
const PROFESSOR = { id: 'p1', ip: '10.0.0.1' };

function setup({ status = 'OPEN', headcount = true, statuses = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'] } = {}) {
  const saved = new Map();
  const entries = [];
  const own = (professorId) => {
    if (professorId !== 'p1') throw new ForbiddenError('Nuk jeni profesori i kësaj seance.');
  };
  const records = statuses.map((s) => ({ status: s }));
  const service = new HeadcountService({
    repository: { async find(id) { return saved.get(id) ?? null; }, async save(id, count) { saved.set(id, count); } },
    attendance: { async getSessionRecords(_id, professorId) { own(professorId); return records; } },
    sessions: { async getOwnSession(id, professorId) { own(professorId); return { id, status, security: { headcount } }; } },
    audit: { async record(entry) { entries.push(entry); } },
    now: () => NOW,
  });
  return { service, saved, entries, records };
}

test('compareHeadcount: too many marked, not all marked, or a match', () => {
  assert.deepEqual(compareHeadcount({ people: 39, marked: 41 }), { result: HeadcountResult.TOO_MANY_MARKED, difference: 2 });
  assert.deepEqual(compareHeadcount({ people: 41, marked: 39 }), { result: HeadcountResult.NOT_ALL_MARKED, difference: 2 });
  assert.deepEqual(compareHeadcount({ people: 0, marked: 0 }), { result: HeadcountResult.MATCH, difference: 0 });
});

test('headcount: PRESENT and LATE count as marked; the count is stored and audited', async () => {
  const { service, entries } = setup();
  assert.deepEqual(await service.getHeadcount('c1', 'p1'), { marked: 2, count: null });

  const count = { people: 1, marked: 2, countedAt: NOW };
  assert.deepEqual(await service.saveHeadcount('c1', 1, PROFESSOR), { marked: 2, count });
  assert.deepEqual(await service.getHeadcount('c1', 'p1'), { marked: 2, count });
  assert.deepEqual(entries, [{
    action: 'session.headcount', actorId: 'p1', entityType: 'ClassSession', entityId: 'c1',
    details: { people: 1, marked: 2 }, ip: '10.0.0.1',
  }]);
});

test('headcount: a later scan does not change the old comparison; a new count replaces it', async () => {
  const { service, records } = setup();
  await service.saveHeadcount('c1', 2, PROFESSOR);
  records.push({ status: 'PRESENT' });
  const later = await service.getHeadcount('c1', 'p1');
  assert.deepEqual([later.marked, later.count.marked], [3, 2]);
  assert.equal((await service.saveHeadcount('c1', 3, PROFESSOR)).count.marked, 3);
});

test('headcount: refused for another professor, a closed session, rules without it, or a bad number', async () => {
  await assert.rejects(setup().service.saveHeadcount('c1', 5, { id: 'p2' }), { name: 'ForbiddenError' });
  await assert.rejects(setup().service.getHeadcount('c1', 'p2'), { name: 'ForbiddenError' });
  await assert.rejects(setup({ status: 'CLOSED' }).service.saveHeadcount('c1', 5, PROFESSOR), { name: 'InvalidStateError' });
  await assert.rejects(setup({ headcount: false }).service.saveHeadcount('c1', 5, PROFESSOR), { name: 'InvalidStateError' });
  for (const people of [-1, 1.5, 1001, NaN, '5']) {
    const { service, saved } = setup();
    await assert.rejects(service.saveHeadcount('c1', people, PROFESSOR), { name: 'InvalidInputError' });
    assert.equal(saved.size, 0);
  }
});

test('headcount: on for Strict only, and a professor can switch it on elsewhere', () => {
  const factory = new SecurityPolicyFactory();
  const course = { lateAfterMinutes: 15 };
  assert.deepEqual(['RELAXED', 'STANDARD', 'STRICT'].map((level) => factory.create({ level }, course).headcount), [false, false, true]);
  const overrides = factory.cleanOverrides('STANDARD', { headcount: true });
  assert.equal(factory.create({ level: 'STANDARD', overrides }, course).headcount, true);
});

test('headcount over HTTP: the professor 200, a student 403, a bad body 400', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/reports', ReportsRoutes.create(new ReportsController({}), new HeadcountController(setup().service)));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const call = (user, method, body) =>
    fetch(`http://localhost:${server.address().port}/api/reports/sessions/c1/headcount`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${createToken(user)}` },
      body: body && JSON.stringify(body),
    });
  try {
    const professor = { id: 'p1', role: 'PROFESSOR' };
    const saved = await call(professor, 'PUT', { people: 1 });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).count, { people: 1, marked: 2, countedAt: NOW.toISOString() });
    assert.equal((await call(professor, 'GET')).status, 200);
    assert.equal((await call(professor, 'PUT', { people: 'shumë' })).status, 400);
    assert.equal((await call({ id: 's1', role: 'STUDENT' }, 'GET')).status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
