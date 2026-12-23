import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The example secrets written in this repository start like this, so anyone can read them. */
const PLACEHOLDER = 'change-me';

/**
 * A secret key: the environment variable, or, when SECRETS_DIR is set (Docker), a random one made
 * at the first start and kept in that folder, so it survives restarts.
 * In Docker and in production an example value from the repository is refused.
 *
 * @param {string} name e.g. "JWT_SECRET"
 * @param {Record<string, string | undefined>} [variables] replaceable in tests
 * @returns {string | null} null = not set and there is no SECRETS_DIR
 */
export function loadSecret(name, variables = process.env) {
  const { [name]: value, SECRETS_DIR: folder, NODE_ENV: mode } = variables;
  if (value) {
    if ((folder || mode === 'production') && value.startsWith(PLACEHOLDER)) {
      throw new Error(`${name} is an example value from the repository. Set your own, or leave it empty.`);
    }
    return value;
  }
  if (!folder) return null;

  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, name);
  try {
    // "wx" fails if the file is there, so an existing secret is never replaced.
    writeFileSync(file, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  return readFileSync(file, 'utf8').trim();
}
