import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';

export const NotificationSchemas = Object.freeze({
  list: z.object({ limit: z.coerce.number().int().min(1).max(50).default(30) }),
  preferences: z.object({ emailNotifications: z.boolean() }),
});

/** /api/notifications: the logged-in user's own notifications (any role). */
export class NotificationsController {
  #service;

  /** @param {import('../../business/notifications/NotificationService.js').NotificationService} service */
  constructor(service) {
    this.#service = service;
  }

  /** GET ?limit= → { unread, emailNotifications, items[] } */
  list = async (req, res) => {
    res.json(await this.#service.list(AuthGuard.currentUser(req).id, req.validQuery.limit));
  };

  /** POST /:id/read → 204 */
  read = async (req, res) => {
    await this.#service.markRead(AuthGuard.currentUser(req).id, req.params.id);
    res.status(204).end();
  };

  /** POST /read-all → 204 */
  readAll = async (req, res) => {
    await this.#service.markAllRead(AuthGuard.currentUser(req).id);
    res.status(204).end();
  };

  /** PUT /preferences { emailNotifications } → { emailNotifications } */
  preferences = async (req, res) => {
    res.json(await this.#service.setEmailNotifications(AuthGuard.currentUser(req).id, req.body.emailNotifications));
  };
}
