import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proximityPayload } from '@attendly/shared';
import { canHearRoom, reportRoomSignal } from '../src/modules/attendance/room-signal.js';

const READINGS = [{ code: 'A'.repeat(16), rssi: -60 }, { code: 'A'.repeat(16), rssi: -62 }];

function setup(listen) {
  const steps = [];
  const deps = {
    listener: { async listen() { steps.push('listen'); return listen(); } },
    async getChallenge() { steps.push('challenge'); return 'c1'; },
    async sign(text) { steps.push(['sign', text]); return { publicKey: 'k', signature: 's' }; },
    async send(...args) { steps.push(['send', ...args]); },
  };
  return { steps, deps };
}

test('a browser cannot hear the room', () => assert.equal(canHearRoom(), false));

test('listens first, then asks for the challenge, signs and sends', async () => {
  const { steps, deps } = setup(() => ({ readings: READINGS }));
  await reportRoomSignal('session1', deps);
  assert.deepEqual(steps, [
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
  assert.deepEqual(silent.steps, ['listen']);

  const off = setup(() => { throw new Error('Bluetooth is off'); });
  await reportRoomSignal('session1', off.deps);
  assert.deepEqual(off.steps, ['listen']);
});
