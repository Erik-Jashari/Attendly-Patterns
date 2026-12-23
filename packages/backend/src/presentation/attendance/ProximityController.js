import { z } from 'zod';

/** 20 s of listening at about four messages a second, with room for a few laptops nearby. */
const MAX_READINGS = 400;

export const ProximitySchemas = Object.freeze({
  report: z.object({
    // From POST /challenge, asked for after listening (it lives 30 s).
    challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Kërkesa nuk vlen.'),
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/, 'Çelësi i pajisjes nuk vlen.'),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/, 'Nënshkrimi nuk vlen.'),
    readings: z
      .array(z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{16}$/), rssi: z.number().int().min(-127).max(20) }))
      .max(MAX_READINGS),
  }),
});

/** Translates HTTP to ProximityService calls. No business rules here. */
export class ProximityController {
  #service;
  #authGuard;

  /**
   * @param {import('../../business/attendance/ProximityService.js').ProximityService} service
   * @param {typeof import('../../common/auth/auth-guard.js').AuthGuard} authGuard
   */
  constructor(service, authGuard) {
    this.#service = service;
    this.#authGuard = authGuard;
  }

  /** POST /sessions/:id/proximity { challenge, publicKey, signature, readings } → 204, whatever was heard */
  report = async (req, res) => {
    await this.#service.report(req.params.id, this.#authGuard.currentUser(req).id, req.body);
    res.status(204).end();
  };

  /** POST /sessions/:id/proximity/code → 201 { code, broadcastMs }: what this student's phone broadcasts */
  peerCode = async (req, res) => {
    res.status(201).json(await this.#service.issuePeerCode(req.params.id, this.#authGuard.currentUser(req).id));
  };

  /** GET /sessions/:id/proximity → the evidence, for the professor */
  evidence = async (req, res) => {
    res.json(await this.#service.getEvidence(req.params.id, this.#authGuard.currentUser(req).id));
  };
}
