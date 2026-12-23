import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { createRateLimiter } from '../../common/http/rate-limit.js';
import { validateBody } from '../../common/http/validate.js';
import { ProximitySchemas } from './ProximityController.js';

/** The Bluetooth URLs, mounted under /api/attendance next to AttendanceRoutes. */
export class ProximityRoutes {
  static create(controller, authGuard) {
    const router = Router();
    const student = authGuard.requireRole(UserRole.STUDENT);
    const professor = authGuard.requireRole(UserRole.PROFESSOR);
    const perStudent = () => createRateLimiter({ windowMs: 60 * 1000, limit: 10, key: (req) => req.user.id });

    router.get('/sessions/:id/proximity', professor, controller.evidence);
    router.post('/sessions/:id/proximity', student, perStudent(), validateBody(ProximitySchemas.report), controller.report);
    router.post('/sessions/:id/proximity/code', student, perStudent(), controller.peerCode);
    return router;
  }
}
