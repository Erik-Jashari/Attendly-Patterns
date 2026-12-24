import { UserRole } from '@attendly/shared';
import { Router } from 'express';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { validateBody } from '../../common/http/validate.js';
import { HeadcountSchema } from './HeadcountController.js';

/** Connects the /api/reports URLs to ReportsController (Tabela 8-5) and HeadcountController, each with its role. */
export class ReportsRoutes {
  /**
   * @param {import('./ReportsController.js').ReportsController} controller
   * @param {import('./HeadcountController.js').HeadcountController} headcount
   * @returns {import('express').Router}
   */
  static create(controller, headcount) {
    const router = Router();
    const professor = AuthGuard.requireRole(UserRole.PROFESSOR);
    const student = AuthGuard.requireRole(UserRole.STUDENT);
    const admin = AuthGuard.requireRole(UserRole.ADMIN);

    router.get('/courses', professor, controller.getMyCourses);
    router.get('/courses/:id', professor, controller.getCourseReport);
    router.get('/courses/:id/export', professor, controller.exportCourseReport);
    router.get('/courses/:id/trends', professor, controller.getCourseTrends);
    router.get('/courses/:id/at-risk', professor, controller.getAtRiskStudents);
    router.get('/courses/:id/scan-pairs', professor, controller.getScanPairs);
    router.get('/sessions/:id/headcount', professor, headcount.get);
    router.put('/sessions/:id/headcount', professor, validateBody(HeadcountSchema), headcount.save);
    router.get('/me', student, controller.getMyOverview);
    router.get('/university', admin, controller.getUniversityOverview);
    return router;
  }
}
