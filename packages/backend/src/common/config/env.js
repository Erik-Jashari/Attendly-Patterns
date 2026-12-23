import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { loadSecret } from './secrets.js';

/**
 * @param {string} name
 * @returns {string}
 */
function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

/** A comma-separated variable as a list, e.g. "a, b" → ['a', 'b']. Missing → []. */
function list(name) {
  return (process.env[name] ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Settings of an optional external login provider (Microsoft, Google).
 * Without both a client id and a secret the provider is switched off (null), and the
 * login page simply does not show its button. Password login always works.
 */
function loginProvider(prefix, extra) {
  const clientId = process.env[`${prefix}_CLIENT_ID`];
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
  if (!clientId || !clientSecret) return null;
  return Object.freeze({ clientId, clientSecret, ...extra });
}

/**
 * SMTP server for emails (password reset, notifications). Without SMTP_HOST emails are only
 * printed to the server console (ConsoleEmailSender), which is enough in development.
 */
function smtp() {
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  return Object.freeze({
    host,
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    user: process.env.SMTP_USER || null,
    pass: process.env.SMTP_PASS || null,
    from: process.env.SMTP_FROM || 'Attendly <no-reply@attendly.local>',
  });
}

/** The address the browser uses for the app (the Vite dev server in development). */
const publicUrl = (process.env.PUBLIC_URL ?? 'http://localhost:5173').replace(/\/+$/, '');

export const env = Object.freeze({
  databaseUrl: required('DATABASE_URL'),
  port: Number(process.env.PORT ?? 3000),
  jwtSecret: loadSecret('JWT_SECRET') ?? required('JWT_SECRET'),
  isProduction: process.env.NODE_ENV === 'production',

  /**
   * Key that signs QR token values. Optional: without it a random key is made at startup.
   * QR tokens live 30 s, so a new key after a restart only means the projector shows a new code.
   * Set it when more than one backend instance runs, so they all accept each other's codes.
   */
  qrSigningSecret: loadSecret('QR_SIGNING_SECRET') ?? randomBytes(32).toString('base64url'),

  publicUrl,
  /** Cookies get the Secure flag when the app is served over HTTPS. */
  secureCookies: publicUrl.startsWith('https://'),
  /**
   * Which proxies' X-Forwarded-For to trust (Express "trust proxy"), so req.ip is the real client for
   * the rate limits and the audit log. Default loopback (the Vite proxy on this machine); in Docker
   * the nginx container is on the private network: TRUST_PROXY=uniquelocal.
   */
  trustProxy: process.env.TRUST_PROXY || 'loopback',

  microsoft: loginProvider('MICROSOFT', {
    // "common" = work/school and personal accounts, "organizations" = only work/school, or one tenant id.
    tenant: process.env.MICROSOFT_TENANT || 'common',
    // Tenant ids (e.g. UBT's) whose accounts may log in. Empty = any tenant, but then only
    // accounts that are already linked, or personal accounts, can be matched by email.
    allowedTenants: list('MICROSOFT_ALLOWED_TENANTS'),
  }),
  smtp: smtp(),

  /**
   * Roles that must use 2FA (authenticator app). Default: ADMIN. Set MFA_REQUIRED_ROLES= (empty)
   * to make it optional for everyone, e.g. on a demo machine. Professors can always turn it on.
   */
  mfaRequiredRoles: process.env.MFA_REQUIRED_ROLES === undefined ? ['ADMIN'] : list('MFA_REQUIRED_ROLES'),
  /**
   * Key that encrypts the 2FA secrets in the database. Optional: without it the key is derived from
   * JWT_SECRET, so changing JWT_SECRET makes the stored secrets unreadable: those users can no longer
   * finish the 2FA step until 2FA is reset (admin page, or npm run mfa:reset -- <email>).
   */
  mfaEncryptionKey: process.env.MFA_ENCRYPTION_KEY || null,

  google: loginProvider('GOOGLE', {
    // Google Workspace domains (the "hd" claim) whose accounts may log in. Empty = any Google account.
    allowedDomains: list('GOOGLE_ALLOWED_DOMAINS'),
  }),
});
