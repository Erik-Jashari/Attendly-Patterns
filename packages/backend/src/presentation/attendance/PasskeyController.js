import { z } from 'zod';

const base64url = (max) => z.string().regex(/^[A-Za-z0-9_-]+$/).max(max);
const id = base64url(1400); // WebAuthn allows credential ids up to 1023 bytes

/** The browser's passkey answer. The library checks the content; here only the shape and the size. */
const credential = (response) =>
  z.object({
    id,
    rawId: id,
    type: z.literal('public-key'),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
    authenticatorAttachment: z.string().max(40).nullish(),
    response: z.object({ clientDataJSON: base64url(4000), ...response }),
  });

export const PasskeySchemas = Object.freeze({
  register: z.object({
    response: credential({
      attestationObject: base64url(20_000),
      transports: z.array(z.string().max(40)).max(10).optional(),
    }),
    // The phone's scan key and its signature (passkeyPayload), as in a scan.
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/, 'Çelësi i pajisjes nuk vlen.').optional(),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/, 'Nënshkrimi nuk vlen.').optional(),
  }),
  confirm: z.object({
    response: credential({
      authenticatorData: base64url(4000),
      signature: base64url(2000),
      userHandle: base64url(200).nullish(),
    }),
  }),
});

/** Translates HTTP to PasskeyService calls. No business rules here. */
export class PasskeyController {
  #service;
  #authGuard;

  /**
   * @param {import('../../business/attendance/PasskeyService.js').PasskeyService} service
   * @param {typeof import('../../common/auth/auth-guard.js').AuthGuard} authGuard
   */
  constructor(service, authGuard) {
    this.#service = service;
    this.#authGuard = authGuard;
  }

  /** POST /passkey/start → 200 { action, options? } */
  start = async (req, res) => {
    res.json(await this.#service.start(this.#authGuard.currentUser(req).id));
  };

  /** POST /passkey/register { response, publicKey, signature } → 201 { verification, expiresAt } */
  register = async (req, res) => {
    res.status(201).json(await this.#service.register(this.#authGuard.currentUser(req).id, req.body));
  };

  /** POST /passkey/confirm { response } → 201 { verification, expiresAt } */
  confirm = async (req, res) => {
    res.status(201).json(await this.#service.confirm(this.#authGuard.currentUser(req).id, req.body));
  };
}
