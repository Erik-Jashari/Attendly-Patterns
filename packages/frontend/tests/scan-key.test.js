import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWithScanKey } from '../src/modules/attendance/scan-key.js';

/** Same contract as the IndexedDB store (which only exists in a browser). */
class MemoryStore {
  pair;
  async load() { return this.pair; }
  async saveIfAbsent(pair) { return (this.pair ??= pair); }
}

const bytes = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

async function verifies(payload, { publicKey, signature }) {
  const key = await crypto.subtle.importKey('spki', bytes(publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(signature), new TextEncoder().encode(payload));
}

test('signs the payload; the signature does not fit another payload', async () => {
  const signed = await signWithScanKey('seanca ë', new MemoryStore());
  assert.equal(await verifies('seanca ë', signed), true);
  assert.equal(await verifies('tjetër', signed), false);
  assert.match(signed.publicKey, /^[A-Za-z0-9_-]+$/);
  assert.match(signed.signature, /^[A-Za-z0-9_-]{86}$/);
});

test('the private key cannot be exported', async () => {
  const store = new MemoryStore();
  await signWithScanKey('x', store);
  assert.equal(store.pair.privateKey.extractable, false);
  for (const format of ['pkcs8', 'jwk']) {
    await assert.rejects(crypto.subtle.exportKey(format, store.pair.privateKey), { name: 'InvalidAccessError' });
  }
});

test('the same browser keeps its key; another browser has another one', async () => {
  const store = new MemoryStore();
  const first = await signWithScanKey('a', store);
  assert.equal((await signWithScanKey('b', store)).publicKey, first.publicKey);
  assert.notEqual((await signWithScanKey('a', new MemoryStore())).publicKey, first.publicKey);
});

test('two tabs creating the key at once end up with the same key', async () => {
  const store = new MemoryStore();
  const [a, b] = await Promise.all([signWithScanKey('a', store), signWithScanKey('b', store)]);
  assert.equal(a.publicKey, b.publicKey);
});
