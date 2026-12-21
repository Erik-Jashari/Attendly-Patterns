import { readFileSync } from 'node:fs';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';

/** packages/backend/openapi.yaml: the API description, kept next to the code it describes. */
const SPEC_FILE = new URL('../../../openapi.yaml', import.meta.url);

/**
 * /api/docs: the interactive API documentation (Swagger UI) and /api/docs/openapi.json.
 * The file is read once at startup; a broken file stops the server (better than wrong docs).
 */
export function apiDocsRouter() {
  const spec = parse(readFileSync(SPEC_FILE, 'utf8'));
  const router = Router();
  router.get('/openapi.json', (_req, res) => res.json(spec));
  router.use('/', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'Attendly API' }));
  return router;
}
