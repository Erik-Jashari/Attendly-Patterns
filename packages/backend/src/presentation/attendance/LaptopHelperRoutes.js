import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { createRateLimiter } from '../../common/http/rate-limit.js';
import { validateBody } from '../../common/http/validate.js';
import { LaptopHelperSchemas } from './LaptopHelperController.js';

/** The URLs of the program on the professor's laptop, mounted under /api/attendance next to AttendanceRoutes. */
export class LaptopHelperRoutes {
  static create(controller, authGuard) {
    const router = Router();
    const professor = authGuard.requireRole(UserRole.PROFESSOR);
    // Per IP, against guessing: a code has 31^6 possibilities and lives five minutes.
    const pairLimit = createRateLimiter({ windowMs: 60 * 1000, limit: 20 });

    router.post('/sessions/:id/helper-code', professor, controller.offer);
    router.get('/sessions/:id/helper', professor, controller.status);
    // No login: the program has only the pairing code, then its own token.
    router.post('/helper/pair', pairLimit, validateBody(LaptopHelperSchemas.pair), controller.pair);
    router.get('/helper/room-code', controller.roomCode);
    return router;
  }
}
