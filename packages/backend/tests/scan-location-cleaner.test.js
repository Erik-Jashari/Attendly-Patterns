import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { ScanLocationCleaner } from '../src/business/attendance/ScanLocationCleaner.js';

const NOW = new Date('2026-12-24T12:00:00Z');

/** Remembers the limits it was asked for. */
function fakeRepository({ fail = false } = {}) {
  return {
    limits: [],
    async forgetScanOrigins(before) {
      this.limits.push(before);
      if (fail) throw new Error('database down');
      return 0;
    },
  };
}

test('ScanLocationCleaner: the limit is exactly 30 days ago', async () => {
  const repository = fakeRepository();
  await new ScanLocationCleaner(repository, 1000, () => NOW).clean();
  assert.deepEqual(repository.limits, [new Date('2026-11-24T12:00:00Z')]);
});

test('ScanLocationCleaner: runs at start and then on every interval, with one timer; stop() stops it', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const repository = fakeRepository();
  const cleaner = new ScanLocationCleaner(repository, 1000, () => NOW);
  cleaner.start();
  cleaner.start();
  assert.equal(repository.limits.length, 1);
  t.mock.timers.tick(2000);
  assert.equal(repository.limits.length, 3);

  cleaner.stop();
  t.mock.timers.tick(5000);
  assert.equal(repository.limits.length, 3);
});

test('ScanLocationCleaner: an error is logged and the timer keeps running', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const log = t.mock.method(globalThis.console, 'error', () => {});
  const repository = fakeRepository({ fail: true });
  const cleaner = new ScanLocationCleaner(repository, 1000, () => NOW);
  cleaner.start();
  await setImmediate();
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.equal(repository.limits.length, 2);
  assert.equal(log.mock.callCount(), 2);
  cleaner.stop();
});
