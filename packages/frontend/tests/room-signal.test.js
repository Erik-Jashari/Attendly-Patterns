import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proximityPayload } from '@attendly/shared';
import { canHearRoom, condense, reportRoomSignal } from '../src/modules/attendance/room-signal.js';

const READINGS = [{ code: 'A'.repeat(16), rssi: -60 }, { code: 'A'.repeat(16), rssi: -62 }];

const SENDING = [['code', 'session1'], ['broadcast', { code: 'mine', ms: 120_000 }]];

function setup(listen, broadcast = () => {}) {
  const steps = [];
  const deps = {
    async getCode(sessionId) { steps.push(['code', sessionId]); return { code: 'mine', broadcastMs: 120_000 }; },
    listener: {
      async broadcast(what) { steps.push(['broadcast', what]); return broadcast(); },
      async listen() { steps.push('listen'); return listen(); },
    },
    async getChallenge() { steps.push('challenge'); return 'c1'; },
    async sign(text) { steps.push(['sign', text]); return { publicKey: 'k', signature: 's' }; },
    async send(...args) { steps.push(['send', ...args]); },
  };
  return { steps, deps };
}

test('a browser cannot hear the room', () => assert.equal(canHearRoom(), false));

test('broadcasts its own code and listens, then asks for the challenge, signs and sends', async () => {
  const { steps, deps } = setup(() => ({ readings: READINGS }));
  await reportRoomSignal('session1', deps);
  assert.deepEqual(steps, [
    ...SENDING,
    'listen',
    'challenge',
    ['sign', proximityPayload({ challenge: 'c1', sessionId: 'session1', readings: READINGS })],
    ['send', 'session1', { publicKey: 'k', signature: 's', challenge: 'c1', readings: READINGS }],
  ]);
});

test('hearing nothing sends nothing, and Bluetooth problems never throw', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const silent = setup(() => ({ readings: [] }));
  await reportRoomSignal('session1', silent.deps);
  assert.deepEqual(silent.steps, [...SENDING, 'listen']);

  const off = setup(() => { throw new Error('Bluetooth is off'); });
  await reportRoomSignal('session1', off.deps);
  assert.deepEqual(off.steps, [...SENDING, 'listen']);
});

test('a phone that cannot broadcast still listens; one that was refused Bluetooth does not ask twice', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const failing = (code) => setup(() => ({ readings: READINGS }), () => { throw Object.assign(new Error('no'), { code }); });
  const old = failing('UNIMPLEMENTED');
  await reportRoomSignal('session1', old.deps);
  assert.equal(old.steps.at(-1)[0], 'send');
  const denied = failing('DENIED');
  await reportRoomSignal('session1', denied.deps);
  assert.deepEqual(denied.steps, SENDING);

  const off = setup(() => ({ readings: READINGS }));
  off.deps.getCode = async () => { throw new Error('Kjo seancë nuk përdor Bluetooth mes studentëve.'); };
  await reportRoomSignal('session1', off.deps);
  assert.equal(off.steps.at(-1)[0], 'send');
});

test('a full class fits in one report, with the weak laptop and every median kept', () => {
  assert.equal(condense(READINGS), READINGS);
  const readings = [];
  for (let phone = 0; phone < 120; phone += 1) {
    for (let i = 0; i < 24; i += 1) readings.push({ code: `phone${phone}`, rssi: -60 - (i % 9) });
  }
  for (let i = 0; i < 24; i += 1) readings.push({ code: 'laptop', rssi: -80 - (i % 5) });
  const kept = condense(readings);
  assert.ok(kept.length <= 300);
  assert.equal(new Set(kept.map((r) => r.code)).size, 121);
  assert.equal(kept.filter((r) => r.code === 'laptop').length, 2);

  const few = condense([...Array(400).keys()].map((i) => ({ code: i % 2 ? 'a' : 'b', rssi: -90 + (i % 21) })));
  const a = few.filter((r) => r.code === 'a').map((r) => r.rssi);
  assert.equal(a.length, 150);
  assert.ok(Math.abs(a[75] - -80) <= 1);

  const crowd = [...Array(500).keys()].map((i) => ({ code: `p${i % 250}`, rssi: i % 250 === 7 ? -40 : -80 }));
  assert.ok(condense(crowd).length <= 300);
  assert.ok(condense(crowd).some((r) => r.code === 'p7'));
});
