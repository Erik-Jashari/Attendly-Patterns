/* global fetch, URL */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import express from 'express';
import { apiDocsRouter } from '../src/common/http/api-docs.js';

/** Every route the presentation layer registers, as "METHOD /api/<mount>/<path>" in OpenAPI form. */
function registeredRoutes() {
  const mounts = { admin: 'admin', attendance: 'attendance', auth: 'auth', justifications: 'justifications', notifications: 'notifications', reports: 'reports', sessions: 'sessions' };
  const routes = [];
  for (const [folder, mount] of Object.entries(mounts)) {
    const dir = new URL(`../src/presentation/${folder}/`, import.meta.url);
    for (const file of readdirSync(dir).filter((name) => name.endsWith('Routes.js'))) {
      const source = readFileSync(new URL(file, dir), 'utf8');
      for (const [, method, path] of source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)) {
        const full = `/api/${mount}${path === '/' ? '' : path}`.replace(/:(\w+)/g, '{$1}');
        routes.push(`${method.toUpperCase()} ${full}`);
      }
    }
  }
  return routes;
}

test('api docs: openapi.json is served and every registered route is documented', async () => {
  const app = express();
  app.use('/api/docs', apiDocsRouter());
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/docs`;
    const spec = await (await fetch(`${base}/openapi.json`)).json();
    assert.equal(spec.openapi, '3.1.0');

    const documented = new Set(
      Object.entries(spec.paths).flatMap(([path, item]) =>
        Object.keys(item)
          .filter((key) => ['get', 'post', 'put', 'patch', 'delete'].includes(key))
          .map((method) => `${method.toUpperCase()} ${path}`),
      ),
    );
    const missing = registeredRoutes().filter((route) => !documented.has(route));
    assert.deepEqual(missing, [], 'routes missing from openapi.yaml');

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /swagger-ui/);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
