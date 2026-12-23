import { z } from 'zod';

export const LaptopHelperSchemas = Object.freeze({
  // Typed by hand: small letters, spaces and dashes are fine.
  pair: z.object({
    code: z.string().max(20).transform((text) => text.replace(/[\s-]/g, '').toUpperCase()),
  }),
});

/** Translates HTTP to LaptopHelperService calls. No business rules here. */
export class LaptopHelperController {
  #service;
  #authGuard;

  /**
   * @param {import('../../business/attendance/LaptopHelperService.js').LaptopHelperService} service
   * @param {typeof import('../../common/auth/auth-guard.js').AuthGuard} authGuard
   */
  constructor(service, authGuard) {
    this.#service = service;
    this.#authGuard = authGuard;
  }

  /** POST /sessions/:id/helper-code → { code, expiresAt } */
  offer = async (req, res) => {
    res.status(201).json(await this.#service.offerPairing(req.params.id, this.#authGuard.currentUser(req).id));
  };

  /** GET /sessions/:id/helper → { broadcasting, codeWaiting } */
  status = async (req, res) => {
    res.json(await this.#service.getStatus(req.params.id, this.#authGuard.currentUser(req).id));
  };

  /** POST /helper/pair { code } → { token, course, room } */
  pair = async (req, res) => {
    res.json(await this.#service.pair(req.body.code));
  };

  /** GET /helper/room-code, with the token from /helper/pair → { code, changesInMs } */
  roomCode = async (req, res) => {
    const [, token = ''] = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '') ?? [];
    res.set('Cache-Control', 'no-store').json(await this.#service.getRoomCode(token));
  };
}
