import assert from 'node:assert/strict';
import { test } from 'node:test';
/* global fetch, TextDecoder, AbortController, setTimeout */
import express from 'express';
import { createToken } from '../src/common/auth/token.js';
import { ForbiddenError, InvalidStateError } from '../src/common/errors/domain-errors.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { EventHub } from '../src/common/realtime/EventHub.js';
import { SessionsController } from '../src/presentation/sessions/SessionsController.js';
import { SessionsRoutes } from '../src/presentation/sessions/SessionsRoutes.js';

// ---------- EventHub ----------

test('EventHub: only the subscribers of the topic get the event; unsubscribe stops it', () => {
  const at = new Date('2026-12-20T10:00:00Z');
  const hub = new EventHub(() => at);
  const a = [];
  const b = [];
  const stopA = hub.subscribe('session:1', (e) => a.push(e));
  hub.subscribe('session:2', (e) => b.push(e));

  assert.equal(hub.publish('session:1', 'state', { status: 'OPEN' }), 1);
  assert.deepEqual(a, [{ type: 'state', data: { status: 'OPEN' }, at }]);
  assert.deepEqual(b, []);
  assert.equal(hub.subscriberCount('session:1'), 1);

  stopA();
  stopA(); // twice is harmless
  assert.equal(hub.publish('session:1', 'state', {}), 0);
  assert.equal(hub.subscriberCount('session:1'), 0);
  assert.equal(a.length, 1);
});

test('EventHub: a failing subscriber is logged and the others still get the event', (t) => {
  const errors = t.mock.method(globalThis.console, 'error', () => {});
  const hub = new EventHub();
  const got = [];
  hub.subscribe('x', () => { throw new Error('boom'); });
  hub.subscribe('x', (e) => got.push(e.type));
  assert.equal(hub.publish('x', 'token'), 2);
  assert.deepEqual(got, ['token']);
  assert.equal(errors.mock.callCount(), 1);
  assert.throws(() => hub.subscribe('x', null), TypeError);
});

// ---------- GET /api/sessions/:id/events (real HTTP, real JWT, fake service) ----------

/** Reads SSE frames from a fetch response until `count` events arrived. */
async function readEvents(response, count) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';
  while (events.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const type = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.+)$/m.exec(frame)?.[1];
      if (type) events.push({ type, data: JSON.parse(data) });
    }
  }
  return { events, reader };
}

function fakeSessions({ status = 'OPEN' } = {}) {
  const session = { id: 's1', professorId: 'p1', status, endTime: new Date('2026-12-20T12:00:00Z') };
  let n = 0;
  return {
    calls: [],
    async getOwnSession(id, professorId) {
      if (professorId !== 'p1') throw new ForbiddenError('Nuk jeni profesori i kësaj seance.');
      return session;
    },
    async getCurrentToken(id, professorId) {
      this.calls.push(professorId);
      if (session.status !== 'OPEN') throw new InvalidStateError('Seanca nuk është e hapur.');
      n += 1;
      const expires = new Date(Date.now() + 30_000);
      const value = `token-${n}`;
      return { value, qrText: () => value, lifetime: 30, expiresAt: () => expires };
    },
  };
}

async function withServer(service, hub, run) {
  const app = express();
  app.use('/api/sessions', SessionsRoutes.create(new SessionsController(service, hub)));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}/api/sessions`;
  const open = (path, user, signal) =>
    fetch(base + path, { headers: user ? { authorization: `Bearer ${createToken(user)}` } : {}, signal });
  try {
    await run(open);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const professor = { id: 'p1', role: 'PROFESSOR' };

test('events: a snapshot (state + current token), then the published events of that session only', async () => {
  const hub = new EventHub();
  const service = fakeSessions();
  await withServer(service, hub, async (open) => {
    const controller = new AbortController();
    const res = await open('/s1/events', professor, controller.signal);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/event-stream/);
    assert.equal(res.headers.get('cache-control'), 'no-cache, no-transform');

    const first = await readEvents(res, 2);
    assert.deepEqual(first.events.map((e) => e.type), ['state', 'token']);
    assert.equal(first.events[0].data.status, 'OPEN');
    assert.equal(first.events[1].data.value, 'token-1');
    assert.deepEqual(service.calls, ['p1']); // the token is asked for the logged-in professor

    hub.publish('session:other', 'attendance', { studentId: 'x' }); // another session: not sent
    hub.publish('session:s1', 'token', { value: 'token-1', expiresAt: new Date() }); // already sent: skipped
    hub.publish('session:s1', 'attendance', { studentId: 'st1', status: 'PRESENT' });
    hub.publish('session:s1', 'state', { status: 'CLOSED', endTime: new Date() });
    const reader = first.reader;
    const next = await readEvents({ body: { getReader: () => reader } }, 2);
    assert.deepEqual(next.events.map((e) => [e.type, e.data.status]), [['attendance', 'PRESENT'], ['state', 'CLOSED']]);

    assert.equal(hub.subscriberCount('session:s1'), 1);
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(hub.subscriberCount('session:s1'), 0); // the stream unsubscribed when the browser left
  });
});

test('events: a closed session gets only its state (no token); other professor 403, student 403, no login 401', async () => {
  const hub = new EventHub();
  await withServer(fakeSessions({ status: 'CLOSED' }), hub, async (open) => {
    const controller = new AbortController();
    const res = await open('/s1/events', professor, controller.signal);
    const { events } = await readEvents(res, 1);
    assert.deepEqual(events.map((e) => [e.type, e.data.status]), [['state', 'CLOSED']]);
    controller.abort();

    const other = await open('/s1/events', { id: 'p2', role: 'PROFESSOR' });
    assert.equal(other.status, 403);
    assert.match(other.headers.get('content-type'), /json/);
    assert.equal((await open('/s1/events', { id: 'st', role: 'STUDENT' })).status, 403);
    assert.equal((await open('/s1/events')).status, 401);
  });
});
