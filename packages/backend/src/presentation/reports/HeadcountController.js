import { MAX_HEADCOUNT } from '@attendly/shared';
import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';

/** Shape of the request body (checked by validateBody). */
export const HeadcountSchema = z.object({ people: z.number().int().min(0).max(MAX_HEADCOUNT) });

/** Translates HTTP to HeadcountService calls and back to JSON. */
export class HeadcountController {
  #service;

  /** @param {import('../../business/reports/HeadcountService.js').HeadcountService} service */
  constructor(service) {
    this.#service = service;
  }

  /** GET /api/reports/sessions/:id/headcount → 200 { marked, count: { people, marked, countedAt } | null } */
  get = async (req, res) => {
    res.json(await this.#service.getHeadcount(req.params.id, AuthGuard.currentUser(req).id));
  };

  /** PUT /api/reports/sessions/:id/headcount { people } → 200, the same as get */
  save = async (req, res) => {
    const actor = { id: AuthGuard.currentUser(req).id, ip: req.ip };
    res.json(await this.#service.saveHeadcount(req.params.id, req.body.people, actor));
  };
}
