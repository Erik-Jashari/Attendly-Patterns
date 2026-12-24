import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { createRateLimiter } from '../../common/http/rate-limit.js';
import { validateBody } from '../../common/http/validate.js';
import { AttendanceSchemas } from './AttendanceController.js';
import { PasskeySchemas } from './PasskeyController.js';

export class AttendanceRoutes {
  static create(controller, authGuard, passkeys) {
    const router = Router();
    const student = authGuard.requireRole(UserRole.STUDENT);
    const professor = authGuard.requireRole(UserRole.PROFESSOR);
    // Per student, not per IP: a whole classroom shares the university Wi-Fi's IP.
    const scanLimit = createRateLimiter({ windowMs: 60 * 1000, limit: 20, key: (req) => req.user.id });
    const challengeLimit = createRateLimiter({ windowMs: 60 * 1000, limit: 20, key: (req) => req.user.id });
    const passkeyLimit = createRateLimiter({ windowMs: 60 * 1000, limit: 30, key: (req) => req.user.id });

    router.post('/challenge', student, challengeLimit, controller.challenge);
    router.post('/scan', student, scanLimit, validateBody(AttendanceSchemas.scan), controller.scan);
    router.post('/passkey/start', student, passkeyLimit, passkeys.start);
    router.post('/passkey/register', student, passkeyLimit, validateBody(PasskeySchemas.register), passkeys.register);
    router.post('/passkey/confirm', student, passkeyLimit, validateBody(PasskeySchemas.confirm), passkeys.confirm);
    router.get('/me', student, controller.myAttendance);
    router.get('/payment', student, controller.payment);
    router.get('/sessions/:id', professor, controller.sessionRecords);
    router.get('/sessions/:id/roster', professor, controller.roster);
    router.get('/sessions/:id/flagged', professor, controller.flagged);
    router.post('/sessions/:id/records', professor, validateBody(AttendanceSchemas.mark), controller.mark);
    router.patch('/records/:id', professor, validateBody(AttendanceSchemas.change), controller.change);
    router.post('/records/:id/review', professor, validateBody(AttendanceSchemas.review), controller.review);
    return router;
  }
}
