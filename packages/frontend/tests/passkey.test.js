import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passkeyPayload } from '@attendly/shared';
import { confirmStudent } from '../src/modules/attendance/passkey.js';

const answer = { id: 'cred', response: { clientDataJSON: 'data' } };
const named = (name) => Object.assign(new Error('english text'), { name });

function setup({ supported = true, prompt = async () => answer } = {}) {
  const calls = [];
  const api = {
    registerPasskey: async (body) => (calls.push(['register', body]), 'v1'),
    confirmPasskey: async (body) => (calls.push(['confirm', body]), 'v2'),
  };
  const deps = {
    prompt: { supported: () => supported, register: prompt, confirm: prompt },
    sign: async (payload) => ({ publicKey: 'key', signature: payload }),
  };
  return { calls, run: (action) => confirmStudent({ action, options: {} }, api, deps) };
}

test('the first time sends the new passkey signed by the scan key; later only the answer', async () => {
  const { calls, run } = setup();
  assert.equal(await run('REGISTER'), 'v1');
  assert.equal(await run('CONFIRM'), 'v2');
  assert.deepEqual(calls, [
    ['register', { response: answer, publicKey: 'key', signature: passkeyPayload(answer) }],
    ['confirm', { response: answer }],
  ]);
});

test('cancelled, impossible and unsupported each give a message in Albanian, and nothing is sent', async () => {
  const fails = (name) => setup({ prompt: async () => { throw named(name); } });
  const cancelled = fails('NotAllowedError');
  await assert.rejects(cancelled.run('CONFIRM'), /anulua/);
  await assert.rejects(fails('NotSupportedError').run('REGISTER'), /kyçje ekrani/);
  await assert.rejects(setup({ supported: false }).run('CONFIRM'), /shfletues/);
  assert.equal(cancelled.calls.length, 0);
});
