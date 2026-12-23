/* global fetch */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { HelperPairingStore } from '../src/business/attendance/HelperPairingStore.js';
import { LaptopHelperService } from '../src/business/attendance/LaptopHelperService.js';
import { RoomCodeStore } from '../src/business/attendance/RoomCodeStore.js';
import { ForbiddenError } from '../src/common/errors/domain-errors.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { LaptopHelperController } from '../src/presentation/attendance/LaptopHelperController.js';
import { LaptopHelperRoutes } from '../src/presentation/attendance/LaptopHelperRoutes.js';

function setup({ bluetoothLaptop = true } = {}) {
  const clock = { now: new Date('2026-12-10T09:00:00Z') };
  const now = () => clock.now;
  const session = (id, professorId) => ({
    id, professorId, status: 'OPEN', courseCode: `DEV-${id}`, room: { name: 'A1' }, security: { bluetoothLaptop },
  });
  const all = { c1: session('c1', 'p1'), c2: session('c2', 'p2') };
  const sessions = {
    async getOwnSession(id, professorId) {
      if (all[id].professorId !== professorId) throw new ForbiddenError('no');
      return all[id];
    },
  };
  const roomCodes = new RoomCodeStore(now);
  const service = new LaptopHelperService({ sessions, pairings: new HelperPairingStore(now), roomCodes, now });
  const wait = (ms) => { clock.now = new Date(clock.now.getTime() + ms); };
  const pair = async (id = 'c1') => service.pair((await service.offerPairing(id, all[id].professorId)).code);
  return { service, all, roomCodes, wait, pair };
}

test('pairing: the code gives a token for that session\'s room code only', async () => {
  const s = setup();
  const { code } = await s.service.offerPairing('c1', 'p1');
  assert.match(code, /^[A-HJKMNP-Z2-9]{6}$/);
  const { token, course, room } = await s.service.pair(code);
  assert.deepEqual([course, room], ['DEV-c1', 'A1']);
  s.wait(4_000);
  const first = await s.service.getRoomCode(token);
  assert.equal(s.roomCodes.sessionOf(first.code), 'c1');
  assert.equal(first.changesInMs, 10_000);
  s.wait(4_000);
  assert.deepEqual(await s.service.getRoomCode(token), { code: first.code, changesInMs: 6_000 });
  s.wait(6_000);
  assert.notEqual((await s.service.getRoomCode(token)).code, first.code);
});

test('pairing: a code works once, for five minutes, and a new one replaces it', async () => {
  const s = setup();
  const { code: used } = await s.service.offerPairing('c1', 'p1');
  await s.service.pair(used);
  await assert.rejects(s.service.pair(used), { code: 'INVALID_INPUT' });

  const { code: replaced } = await s.service.offerPairing('c1', 'p1');
  const { code: expired } = await s.service.offerPairing('c1', 'p1');
  await assert.rejects(s.service.pair(replaced), { code: 'INVALID_INPUT' });
  s.wait(5 * 60_000);
  await assert.rejects(s.service.pair(expired), { code: 'INVALID_INPUT' });
});

test('pairing: only the session\'s professor, while it is open and uses Bluetooth', async () => {
  await assert.rejects(setup().service.offerPairing('c1', 'p2'), { code: 'FORBIDDEN' });
  await assert.rejects(setup().service.getStatus('c1', 'p2'), { code: 'FORBIDDEN' });
  await assert.rejects(setup({ bluetoothLaptop: false }).service.offerPairing('c1', 'p1'), { code: 'INVALID_STATE' });
  const s = setup();
  s.all.c1.status = 'CLOSED';
  await assert.rejects(s.service.offerPairing('c1', 'p1'), { code: 'INVALID_STATE' });
});

test('a second laptop replaces the first one, and other sessions are untouched', async () => {
  const s = setup();
  const first = await s.pair('c1');
  const other = await s.pair('c2');
  const second = await s.pair('c1');
  await assert.rejects(s.service.getRoomCode(first.token), { code: 'UNAUTHENTICATED' });
  await s.service.getRoomCode(second.token);
  await s.service.getRoomCode(other.token);
});

test('a token ends with the session, with the professor\'s access, and after 12 hours', async () => {
  const closed = setup();
  const { token } = await closed.pair();
  closed.all.c1.status = 'CLOSED';
  await assert.rejects(closed.service.getRoomCode(token), { code: 'INVALID_STATE' });

  const moved = setup();
  const paired = await moved.pair();
  moved.all.c1.professorId = 'p2';
  await assert.rejects(moved.service.getRoomCode(paired.token), { code: 'FORBIDDEN' });

  const old = setup();
  const { token: oldToken } = await old.pair();
  old.wait(12 * 60 * 60_000);
  await assert.rejects(old.service.getRoomCode(oldToken), { code: 'UNAUTHENTICATED' });
});

test('status: broadcasting from the first room code until 40 s after the last one', async () => {
  const s = setup();
  const { code } = await s.service.offerPairing('c1', 'p1');
  assert.deepEqual(await s.service.getStatus('c1', 'p1'), { broadcasting: false, codeWaiting: true });
  const { token } = await s.service.pair(code);
  assert.deepEqual(await s.service.getStatus('c1', 'p1'), { broadcasting: false, codeWaiting: false });
  await s.service.getRoomCode(token);
  assert.deepEqual(await s.service.getStatus('c1', 'p1'), { broadcasting: true, codeWaiting: false });
  s.wait(40_001);
  assert.deepEqual(await s.service.getStatus('c1', 'p1'), { broadcasting: false, codeWaiting: false });
});

test('laptop helper over HTTP: pairs without a login, and guessing is limited', async () => {
  const s = setup();
  const guard = {
    requireRole: (role) => (req, res, next) => {
      if (req.get('authorization') !== `Bearer login-${role}`) return res.status(401).json({});
      req.user = { id: 'p1', role };
      next();
    },
    currentUser: (req) => req.user,
  };
  const app = express();
  app.use(express.json());
  app.use('/api/attendance', LaptopHelperRoutes.create(new LaptopHelperController(s.service, guard), guard));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const call = (path, { token, body, method = body ? 'POST' : 'GET' } = {}) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/attendance${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
  try {
    assert.equal((await call('/sessions/c1/helper-code', { method: 'POST' })).status, 401);
    const offered = await call('/sessions/c1/helper-code', { method: 'POST', token: 'login-PROFESSOR' });
    assert.equal(offered.status, 201);
    const { code } = await offered.json();

    // As a person might type it.
    const typed = ` ${code.slice(0, 3).toLowerCase()}-${code.slice(3)} `;
    const { token } = await (await call('/helper/pair', { body: { code: typed } })).json();
    const room = await call('/helper/room-code', { token });
    assert.equal(room.headers.get('cache-control'), 'no-store');
    assert.equal(s.roomCodes.sessionOf((await room.json()).code), 'c1');

    assert.equal((await call('/helper/room-code')).status, 401);
    assert.equal((await call('/helper/room-code', { token: 'login-PROFESSOR' })).status, 401);
    assert.equal((await call('/sessions/c1/helper', { token })).status, 401); // the token opens nothing else

    const answers = [];
    for (let i = 0; i < 20; i++) answers.push((await call('/helper/pair', { body: { code: 'AAAAAA' } })).status);
    assert.equal(answers[0], 400);
    assert.equal(answers.at(-1), 429);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
