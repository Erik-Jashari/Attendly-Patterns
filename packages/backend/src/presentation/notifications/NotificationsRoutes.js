import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { validateBody, validateQuery } from '../../common/http/validate.js';
import { NotificationSchemas } from './NotificationsController.js';

export class NotificationsRoutes {
  /** @param {import('./NotificationsController.js').NotificationsController} controller */
  static create(controller) {
    const router = Router();
    router.use(AuthGuard.requireRole(...Object.values(UserRole)));

    router.get('/', validateQuery(NotificationSchemas.list), controller.list);
    router.post('/read-all', controller.readAll);
    router.post('/:id/read', controller.read);
    router.put('/preferences', validateBody(NotificationSchemas.preferences), controller.preferences);
    return router;
  }
}
