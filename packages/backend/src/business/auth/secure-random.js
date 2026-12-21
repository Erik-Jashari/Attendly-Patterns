// Helpers for secrets that are sent to the user once and stored only as a hash
// (refresh tokens, password reset links, login codes, OAuth state/nonce/PKCE verifier).
import { createHash, randomBytes } from 'node:crypto';

/** 256 random bits as base64url (43 characters). */
export function randomToken() {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 as hex. A database leak then reveals no usable token. */
export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** PKCE: the challenge sent to the provider for a verifier kept on the server. */
export function pkceChallenge(verifier) {
  return createHash('sha256').update(verifier).digest('base64url');
}
