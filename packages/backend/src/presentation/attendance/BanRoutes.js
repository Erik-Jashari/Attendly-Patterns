import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { validateBody } from '../../common/http/validate.js';
import { BanSchemas } from './BanController.js';

/** The ban URLs, mounted under /api/attendance next to AttendanceRoutes. */
export class BanRoutes {
  static create(controller, authGuard) {
    const router = Router();
    const professor = authGuard.requireRole(UserRole.PROFESSOR);
    const admin = authGuard.requireRole(UserRole.ADMIN);
    const professorOrAdmin = authGuard.requireRole(UserRole.PROFESSOR, UserRole.ADMIN);

    router.get('/courses/:courseId/bans', professor, controller.listOwn);
    router.post('/courses/:courseId/bans', professor, validateBody(BanSchemas.ban), controller.ban);
    router.delete('/courses/:courseId/bans/:professorId/:studentId', professorOrAdmin, controller.lift);
    router.get('/students/:studentId/bans', admin, controller.listOfStudent);
    return router;
  }
}
