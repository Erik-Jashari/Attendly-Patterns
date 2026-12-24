import { z } from 'zod';

/** Shape of the request body (checked by validateBody). */
export const SpotCheckSchemas = Object.freeze({ answer: z.object({ answered: z.boolean() }) });

/** Translates HTTP to SpotCheckService calls. No business rules here. */
export class SpotCheckController {
  #service;
  #authGuard;

  /**
   * @param {import('../../business/attendance/SpotCheckService.js').SpotCheckService} service
   * @param {typeof import('../../common/auth/auth-guard.js').AuthGuard} authGuard
   */
  constructor(service, authGuard) {
    this.#service = service;
    this.#authGuard = authGuard;
  }

  /** POST /sessions/:id/spot-check → 200 [{ recordId, student }]: the names to call */
  pick = async (req, res) => {
    res.json(await this.#service.pick(req.params.id, this.#authGuard.actor(req)));
  };

  /** POST /records/:id/spot-check { answered } → 204 */
  answer = async (req, res) => {
    await this.#service.answer(req.params.id, req.body.answered, this.#authGuard.actor(req));
    res.status(204).end();
  };
}
