import { BAN_REASON_MAX, BAN_REASON_MIN } from '@attendly/shared';
import { z } from 'zod';

/** Shape of the request body (checked by validateBody). */
export const BanSchemas = Object.freeze({
  ban: z.object({
    studentId: z.string().trim().min(1).max(64),
    reason: z
      .string()
      .trim()
      .min(BAN_REASON_MIN, `Shkruani arsyen (të paktën ${BAN_REASON_MIN} shkronja).`)
      .max(BAN_REASON_MAX),
  }),
});

/** Translates HTTP to BanService calls. No business rules here. */
export class BanController {
  #service;
  #authGuard;

  /**
   * @param {import('../../business/attendance/BanService.js').BanService} service
   * @param {typeof import('../../common/auth/auth-guard.js').AuthGuard} authGuard
   */
  constructor(service, authGuard) {
    this.#service = service;
    this.#authGuard = authGuard;
  }

  /** GET /courses/:courseId/bans → the students this professor banned */
  listOwn = async (req, res) => {
    res.json(await this.#service.listOwn(req.params.courseId, this.#authGuard.currentUser(req).id));
  };

  /** POST /courses/:courseId/bans { studentId, reason } → 201 ban */
  ban = async (req, res) => {
    const { studentId, reason } = req.body;
    res.status(201).json(await this.#service.ban(this.#authGuard.actor(req), req.params.courseId, studentId, reason));
  };

  /** GET /students/:studentId/bans → every ban of the student (admin) */
  listOfStudent = async (req, res) => {
    res.json(await this.#service.listOfStudent(req.params.studentId));
  };

  /** DELETE /courses/:courseId/bans/:professorId/:studentId → 204 */
  lift = async (req, res) => {
    const { courseId, professorId, studentId } = req.params;
    await this.#service.lift(this.#authGuard.actor(req), { courseId, professorId, studentId });
    res.status(204).end();
  };
}
