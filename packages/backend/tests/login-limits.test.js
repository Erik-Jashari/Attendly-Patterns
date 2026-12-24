/* global fetch */
// A class behind one IP address (the university Wi-Fi) must be able to log in; password guessing must not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { AuthRoutes } from '../src/presentation/auth/AuthRoutes.js';

/** The real routes and limits with a controller that knows one password; every request comes from one IP. */
async function withAuth(run) {
  const answers = {
    login: (req, res) => res.status(req.body.password === 'right' ? 200 : 401).json({}),
    refresh: (req, res) => res.status(req.get('cookie') === 'forged' ? 401 : 200).json({}),
  };
  const controller = new Proxy(answers, { get: (target, name) => target[name] ?? ((_req, res) => res.status(204).end()) });
  const app = express();
  app.use(express.json());
  app.use('/api/auth', AuthRoutes.create(controller));
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const post = async (path, body, headers = {}) => {
    const response = await fetch(`http://localhost:${server.address().port}/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body ?? {}),
    });
    return response.status;
  };
  try {
    await run({
      login: (email, password) => post('/login', { email, password }),
      refresh: (cookie) => post('/refresh', {}, cookie ? { cookie } : {}),
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

/** Calls `request(i)` n times, one after the other. @returns {Promise<Record<string, number>>} how often each status came */
async function times(n, request) {
  const counts = {};
  for (let i = 0; i < n; i++) {
    const status = await request(i);
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

test('login limits: 300 students from one address log in and reload the page', async () => {
  await withAuth(async ({ login, refresh }) => {
    assert.deepEqual(await times(300, (i) => login(`s${i}@ubt.test`, 'right')), { 200: 300 });
    assert.deepEqual(await times(300, () => refresh()), { 200: 300 });
  });
});

test('login limits: 100 wrong passwords from one address, over many accounts, block it', async () => {
  await withAuth(async ({ login }) => {
    assert.deepEqual(await times(110, (i) => login(`s${i}@ubt.test`, 'guess')), { 401: 100, 429: 10 });
    assert.equal(await login('s200@ubt.test', 'right'), 429);
  });
});

test('login limits: right logins in between do not reset the count of wrong ones', async () => {
  await withAuth(async ({ login }) => {
    const mixed = await times(300, (i) => login(`s${i}@ubt.test`, i % 2 ? 'right' : 'guess'));
    assert.equal(mixed[401], 100);
    assert.ok(mixed[429] > 0);
  });
});

test('login limits: one account still gets 10 attempts, and forged page-load cookies 120', async () => {
  await withAuth(async ({ login, refresh }) => {
    assert.deepEqual(await times(12, () => login('s1@ubt.test', 'guess')), { 401: 10, 429: 2 });
    assert.deepEqual(await times(125, () => refresh('forged')), { 401: 120, 429: 5 });
  });
});
