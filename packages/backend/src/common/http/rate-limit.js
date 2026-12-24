// Rate limits for the endpoints attackers like most: login, token refresh, password reset and scan.
// Counters live in memory (one server instance); with several instances they would move to Redis.
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

/**
 * @param {object} options
 * @param {number} options.windowMs
 * @param {number} options.limit requests per window and key
 * @param {(req: import('express').Request) => string} [options.key] default: the client IP
 * @param {boolean} [options.onlyFailures] count only refused requests (status 400 and above). A request counts
 *   while it is being answered, so `limit` is also how many may be waiting at the same moment
 */
export function createRateLimiter({ windowMs, limit, key, onlyFailures = false }) {
  return rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests: onlyFailures,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: key ?? ((req) => ipKeyGenerator(req.ip ?? '')),
    handler: (_req, res) => {
      res.status(429).json({ error: 'Shumë kërkesa. Provoni përsëri pas pak.' });
    },
  });
}

/** The client IP, usable inside a custom key (e.g. IP + email for the login limit). */
export function clientKey(req) {
  return ipKeyGenerator(req.ip ?? '');
}
