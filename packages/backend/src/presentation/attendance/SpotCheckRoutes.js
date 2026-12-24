import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { validateBody } from '../../common/http/validate.js';
import { SpotCheckSchemas } from './SpotCheckController.js';

/** The name check URLs, mounted under /api/attendance next to AttendanceRoutes. */
export class SpotCheckRoutes {
  static create(controller, authGuard) {
    const router = Router();
    const professor = authGuard.requireRole(UserRole.PROFESSOR);

    router.post('/sessions/:id/spot-check', professor, controller.pick);
    router.post('/records/:id/spot-check', professor, validateBody(SpotCheckSchemas.answer), controller.answer);
    return router;
  }
}
