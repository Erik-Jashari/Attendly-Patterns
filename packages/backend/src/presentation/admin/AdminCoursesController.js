import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';

const count = (max) => z.number().int().min(0).max(max);

const courseFields = {
  code: z.string().trim().min(1, 'Kodi është i detyrueshëm.').max(20),
  name: z.string().trim().min(1, 'Emri është i detyrueshëm.').max(160),
  credits: count(60),
  maxAbsences: count(100),
  justificationDeadlineDays: count(60).optional(),
  lateAfterMinutes: count(180).optional(),
  requireLocation: z.boolean().optional(),
  semesterId: z.string().max(64).nullish(), // the service checks that it exists
  professorIds: z.array(z.string().min(1)).max(20).optional(),
  groupIds: z.array(z.string().min(1).max(64)).max(500).optional(),
};

export const AdminCourseSchemas = Object.freeze({
  create: z.object({ ...courseFields, withExercises: z.boolean().optional() }),
  update: z.object(courseFields).partial(),
  enroll: z.object({ identifiers: z.array(z.string().max(254)).min(1).max(2000) }),
});

/** /api/admin/courses */
export class AdminCoursesController {
  #service;

  /** @param {import('../../business/admin/CourseAdminService.js').CourseAdminService} service */
  constructor(service) {
    this.#service = service;
  }

  list = async (_req, res) => {
    res.json(await this.#service.list());
  };

  get = async (req, res) => {
    res.json(await this.#service.get(req.params.id));
  };

  create = async (req, res) => {
    res.status(201).json(await this.#service.create(AuthGuard.actor(req), req.body));
  };

  update = async (req, res) => {
    res.json(await this.#service.update(AuthGuard.actor(req), req.params.id, req.body));
  };

  enrollments = async (req, res) => {
    res.json(await this.#service.listEnrollments(req.params.id));
  };

  /** POST {identifiers: [email | student number]} → {enrolled, errors[]} */
  enroll = async (req, res) => {
    res.json(await this.#service.enroll(AuthGuard.actor(req), req.params.id, req.body.identifiers));
  };

  /** POST text/csv → {enrolled, errors[]} */
  importEnrollments = async (req, res) => {
    if (typeof req.body !== 'string' || !req.body.trim()) {
      res.status(400).json({ error: 'Dërgoni skedarin CSV.' });
      return;
    }
    res.json(await this.#service.importEnrollments(AuthGuard.actor(req), req.params.id, req.body));
  };

  drop = async (req, res) => {
    await this.#service.drop(AuthGuard.actor(req), req.params.id, req.params.studentId);
    res.status(204).end();
  };
}
