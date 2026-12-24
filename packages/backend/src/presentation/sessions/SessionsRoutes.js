import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { validateBody, validateQuery } from '../../common/http/validate.js';
import { SessionsSchemas } from './SessionsController.js';

/**
 * Connects the /api/sessions URLs to SessionsController.
 * Professors run their own sessions (open, close, QR, extend); the admin plans them
 * (timetable, moved lessons, one-off sessions). Cancelling is allowed to both.
 * Students have no route here: a student must never get the QR code without being in the room.
 */
export class SessionsRoutes {
  /**
   * @param {import('./SessionsController.js').SessionsController} controller
   * @returns {import('express').Router}
   */
  static create(controller) {
    const router = Router();
    const professor = AuthGuard.requireRole(UserRole.PROFESSOR);
    const admin = AuthGuard.requireRole(UserRole.ADMIN);
    const staff = AuthGuard.requireRole(UserRole.PROFESSOR, UserRole.ADMIN);

    // Fixed paths before '/:id', otherwise 'mine' or 'timetable' would be taken as an id.
    router.get('/mine', professor, controller.listMine);

    router.get('/security', professor, controller.listSecurities);
    router.put('/security/:courseId', staff, validateBody(SessionsSchemas.courseSecurity), controller.saveSecurity);

    router.get('/timetable', admin, validateQuery(SessionsSchemas.timetableQuery), controller.listTimetable);
    router.post('/timetable', admin, validateBody(SessionsSchemas.slot), controller.createSlot);
    router.put('/timetable/:slotId', admin, validateBody(SessionsSchemas.slot), controller.updateSlot);
    router.delete('/timetable/:slotId', admin, controller.deleteSlot);
    router.post('/timetable/:slotId/move', admin, validateBody(SessionsSchemas.move), controller.moveSlot);

    router.get('/', admin, validateQuery(SessionsSchemas.list), controller.list);
    router.post('/', admin, validateBody(SessionsSchemas.create), controller.create);

    router.get('/:id', staff, controller.get);
    router.post('/:id/open', professor, controller.open);
    router.post('/:id/close', professor, controller.close);
    router.post('/:id/cancel', staff, validateBody(SessionsSchemas.cancel), controller.cancel);
    router.post('/:id/extend', professor, validateBody(SessionsSchemas.extend), controller.extend);
    router.get('/:id/qr', professor, controller.currentQr);
    router.get('/:id/events', professor, controller.events);
    router.get('/:id/second-check', professor, controller.secondCheck);
    router.post('/:id/second-check', professor, controller.startSecondCheck);
    return router;
  }
}
