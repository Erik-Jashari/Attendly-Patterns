import { Router } from 'express';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { clientKey, createRateLimiter } from '../../common/http/rate-limit.js';
import { validateBody } from '../../common/http/validate.js';
import { AuthSchemas } from './AuthController.js';

const MINUTE = 60 * 1000;

/** /api/auth. The rate limits slow down password guessing and token brute force. */
export class AuthRoutes {
  /** @param {import('./AuthController.js').AuthController} controller */
  static create(controller) {
    const router = Router();

    const loginPerAccount = createRateLimiter({
      windowMs: 15 * MINUTE,
      limit: 10,
      key: (req) => `${clientKey(req)}|${String(req.body?.email ?? '').trim().toLowerCase()}`,
    });
    // Only failures count: a whole class on the university Wi-Fi may share one IP, and its logins are no attack.
    const loginPerIp = createRateLimiter({ windowMs: 15 * MINUTE, limit: 100, onlyFailures: true });
    const refreshLimit = createRateLimiter({ windowMs: 15 * MINUTE, limit: 120, onlyFailures: true });
    const resetLimit = createRateLimiter({ windowMs: 60 * MINUTE, limit: 10 });
    const externalLimit = createRateLimiter({ windowMs: 15 * MINUTE, limit: 40 });
    // On top of the account lockout (5 wrong codes): one IP cannot try codes for many accounts.
    const mfaLimit = createRateLimiter({ windowMs: 15 * MINUTE, limit: 30 });

    router.post('/login', loginPerIp, loginPerAccount, validateBody(AuthSchemas.login), controller.login);
    router.post('/refresh', refreshLimit, controller.refresh);
    router.post('/logout', controller.logout);
    router.post(
      '/change-password',
      AuthGuard.requireLogin(),
      validateBody(AuthSchemas.changePassword),
      controller.changePassword,
    );
    router.post('/forgot-password', resetLimit, validateBody(AuthSchemas.forgotPassword), controller.forgotPassword);
    router.post('/reset-password', resetLimit, validateBody(AuthSchemas.resetPassword), controller.resetPassword);

    router.post('/mfa/setup', mfaLimit, validateBody(AuthSchemas.mfaSetup), controller.mfaSetup);
    router.post('/mfa', mfaLimit, validateBody(AuthSchemas.mfa), controller.mfa);
    router.get('/mfa', AuthGuard.requireLogin(), controller.mfaStatus);
    router.post('/mfa/enroll', AuthGuard.requireLogin(), controller.mfaEnroll);
    router.post('/mfa/enroll/confirm', mfaLimit, AuthGuard.requireLogin(), validateBody(AuthSchemas.mfaConfirm), controller.mfaConfirm);
    router.post('/mfa/disable', mfaLimit, AuthGuard.requireLogin(), validateBody(AuthSchemas.mfaDisable), controller.mfaDisable);

    router.get('/providers', controller.providers);
    router.post('/exchange', externalLimit, validateBody(AuthSchemas.exchange), controller.exchange);
    router.get('/:provider/start', externalLimit, controller.startExternal);
    router.get('/:provider/callback', externalLimit, controller.externalCallback);
    return router;
  }
}
