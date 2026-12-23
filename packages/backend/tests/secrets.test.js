import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadSecret } from '../src/common/config/secrets.js';

const withFolder = async (run) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'attendly-secrets-'));
  try {
    await run(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

describe('loadSecret', () => {
  it('makes a long secret once and keeps it, one per name', () =>
    withFolder((folder) => {
      const first = loadSecret('JWT_SECRET', { SECRETS_DIR: folder, JWT_SECRET: '' });
      assert.ok(first.length >= 32);
      assert.equal(loadSecret('JWT_SECRET', { SECRETS_DIR: folder }), first);
      assert.notEqual(loadSecret('QR_SIGNING_SECRET', { SECRETS_DIR: folder }), first);
    }));

  it('prefers the value from the environment', () =>
    withFolder((folder) => {
      assert.equal(loadSecret('JWT_SECRET', { SECRETS_DIR: folder, JWT_SECRET: 'my-own-long-secret' }), 'my-own-long-secret');
    }));

  it('gives null when there is nothing to use', () => {
    assert.equal(loadSecret('JWT_SECRET', {}), null);
  });

  it('refuses an example value in Docker and in production, not in development', () => {
    const value = 'change-me-to-a-long-random-text';
    assert.throws(() => loadSecret('JWT_SECRET', { JWT_SECRET: value, SECRETS_DIR: '/anywhere' }), /example value/);
    assert.throws(() => loadSecret('JWT_SECRET', { JWT_SECRET: value, NODE_ENV: 'production' }), /example value/);
    assert.equal(loadSecret('JWT_SECRET', { JWT_SECRET: value }), value);
  });
});
