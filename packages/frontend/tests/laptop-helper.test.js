import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canRunHelper,
  helperDownloadName,
  helperLink,
  rememberHelper,
  shouldConnectByItself,
} from '../src/modules/attendance/laptop-helper.js';

function memoryStorage() {
  const items = new Map();
  const storage = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
  return () => storage;
}

test('the link and the file name carry the code in the form the program reads (Launch.cs)', () => {
  assert.equal(helperLink('K7M4QX', 'https://a.example'), 'attendly://pair?code=K7M4QX&server=https%3A%2F%2Fa.example');
  assert.equal(helperDownloadName('K7M4QX'), 'Attendly-K7M4QX.exe');
});

test('connects by itself only after a first success, and once per session', () => {
  const used = memoryStorage();
  const tried = memoryStorage();
  assert.equal(shouldConnectByItself('s1', { used, tried }), false);
  rememberHelper('s1', { used, tried });
  assert.equal(shouldConnectByItself('s1', { used, tried }), false); // was connected: closing the program is respected
  assert.equal(shouldConnectByItself('s2', { used, tried }), true);
  assert.equal(shouldConnectByItself('s2', { used, tried }), false);
});

test('blocked storage never breaks the page', () => {
  const blocked = () => { throw new Error('SecurityError'); };
  rememberHelper('s1', { used: blocked, tried: blocked });
  assert.equal(shouldConnectByItself('s1', { used: blocked, tried: blocked }), false);
});

test('only on Windows', () => {
  assert.equal(canRunHelper('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), true);
  assert.equal(canRunHelper('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), false);
});
