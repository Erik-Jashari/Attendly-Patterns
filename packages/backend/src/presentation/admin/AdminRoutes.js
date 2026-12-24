import { UserRole } from '@attendly/shared';
import express, { Router } from 'express';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { validateBody, validateQuery } from '../../common/http/validate.js';
import { AdminCampusSchemas } from './AdminCampusController.js';
import { AdminCourseSchemas } from './AdminCoursesController.js';
import { AdminStructureSchemas } from './AdminStructureController.js';
import { AdminUserSchemas } from './AdminUsersController.js';

/** CSV uploads are sent as text (the global JSON parser has a 100 kB limit, these may be larger). */
const csvBody = express.text({ type: ['text/csv', 'text/plain'], limit: '2mb' });

/** /api/admin: everything here is for administrators only. */
export class AdminRoutes {
  /**
   * @param {object} controllers
   * @param {import('./AdminUsersController.js').AdminUsersController} controllers.users
   * @param {import('./AdminCoursesController.js').AdminCoursesController} controllers.courses
   * @param {import('./AdminCampusController.js').AdminCampusController} controllers.campus
   * @param {import('./AdminStructureController.js').AdminStructureController} controllers.structure
   */
  static create({ users, courses, campus, structure }) {
    const router = Router();
    router.use(AuthGuard.requireRole(UserRole.ADMIN));

    router.get('/users', validateQuery(AdminUserSchemas.list), users.list);
    router.post('/users', validateBody(AdminUserSchemas.create), users.create);
    router.post('/users/import', csvBody, validateQuery(AdminUserSchemas.importQuery), users.importStudents);
    router.post('/users/payment-marks', csvBody, validateQuery(AdminUserSchemas.paymentQuery), users.importPaymentMarks);
    router.get('/users/:id', users.get);
    router.patch('/users/:id', validateBody(AdminUserSchemas.update), users.update);
    router.post('/users/:id/activate', users.activate);
    router.post('/users/:id/deactivate', users.deactivate);
    router.post('/users/:id/reset-password', users.resetPassword);
    router.post('/users/:id/unlock', users.unlock);
    router.post('/users/:id/reset-device', users.resetDevice);
    router.post('/users/:id/reset-mfa', users.resetMfa);
    router.delete('/users/:id/identities/:provider', users.unlinkIdentity);

    router.get('/courses', courses.list);
    router.post('/courses', validateBody(AdminCourseSchemas.create), courses.create);
    router.get('/courses/:id', courses.get);
    router.patch('/courses/:id', validateBody(AdminCourseSchemas.update), courses.update);
    router.get('/courses/:id/enrollments', courses.enrollments);
    router.post('/courses/:id/enrollments', validateBody(AdminCourseSchemas.enroll), courses.enroll);
    router.post('/courses/:id/enrollments/import', csvBody, courses.importEnrollments);
    router.delete('/courses/:id/enrollments/:studentId', courses.drop);

    router.get('/locations', campus.listLocations);
    router.post('/locations', validateBody(AdminCampusSchemas.location), campus.createLocation);
    router.put('/locations/:id', validateBody(AdminCampusSchemas.location), campus.updateLocation);
    router.delete('/locations/:id', campus.deleteLocation);

    router.get('/rooms', campus.listRooms);
    router.post('/rooms', validateBody(AdminCampusSchemas.room), campus.createRoom);
    router.put('/rooms/:id', validateBody(AdminCampusSchemas.room), campus.updateRoom);
    router.delete('/rooms/:id', campus.deleteRoom);

    router.get('/departments', structure.listDepartments);
    router.post('/departments', validateBody(AdminStructureSchemas.department), structure.createDepartment);
    router.put('/departments/:id', validateBody(AdminStructureSchemas.department), structure.updateDepartment);
    router.delete('/departments/:id', structure.deleteDepartment);
    router.post('/years', validateBody(AdminStructureSchemas.createYear), structure.createYear);
    router.put('/years/:id', validateBody(AdminStructureSchemas.updateYear), structure.updateYear);
    router.delete('/years/:id', structure.deleteYear);
    router.post('/directions', validateBody(AdminStructureSchemas.createDirection), structure.createDirection);
    router.put('/directions/:id', validateBody(AdminStructureSchemas.updateDirection), structure.updateDirection);
    router.delete('/directions/:id', structure.deleteDirection);
    router.get('/groups', structure.listGroups);
    router.post('/groups', validateBody(AdminStructureSchemas.group), structure.createGroup);
    router.put('/groups/:id', validateBody(AdminStructureSchemas.group), structure.updateGroup);
    router.delete('/groups/:id', structure.deleteGroup);

    router.get('/semesters', campus.listSemesters);
    router.post('/semesters', validateBody(AdminCampusSchemas.semester), campus.createSemester);
    router.put('/semesters/:id', validateBody(AdminCampusSchemas.semester), campus.updateSemester);
    router.delete('/semesters/:id', campus.deleteSemester);

    router.get('/audit', validateQuery(AdminCampusSchemas.audit), campus.searchAudit);
    return router;
  }
}
