import { JUSTIFICATION_REASON_MAX } from '@attendly/shared';
import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';

export const JustificationSchemas = Object.freeze({
  // Multipart form fields (the file itself is req.file, read by multer).
  submit: z.object({
    recordId: z.string({ error: 'Mungon mungesa.' }).trim().min(1, 'Mungon mungesa.').max(60),
    reason: z
      .string({ error: 'Shkruani arsyen.' })
      .trim()
      .min(1, 'Shkruani arsyen.')
      .max(JUSTIFICATION_REASON_MAX),
  }),
  list: z.object({ status: z.enum(['PENDING', 'DECIDED']).default('PENDING') }),
  approve: z.object({ comment: z.string().trim().max(500).optional() }),
  reject: z.object({
    comment: z.string({ error: 'Shkruani pse e refuzoni.' }).trim().min(3, 'Shkruani pse e refuzoni.').max(500),
  }),
});

/** Translates HTTP to IJustificationsService calls. No business rules here. */
export class JustificationsController {
  #service;

  /** @param {import('../../business/justifications/IJustificationsService.js').IJustificationsService} service */
  constructor(service) {
    this.#service = service;
  }

  /** GET /mine → the student's absences with deadline and justification */
  mine = async (req, res) => {
    res.json(await this.#service.getMyAbsences(AuthGuard.currentUser(req).id));
  };

  /** POST / multipart { recordId, reason, document? } → 201 Justification */
  submit = async (req, res) => {
    const upload = req.file ? { name: req.file.originalname, data: req.file.buffer } : null;
    const justification = await this.#service.submit(AuthGuard.currentUser(req).id, req.body, upload);
    res.status(201).json(justification);
  };

  /** GET /?status=PENDING|DECIDED → the professor's justifications */
  list = async (req, res) => {
    res.json(await this.#service.getForProfessor(AuthGuard.currentUser(req).id, req.validQuery));
  };

  /** POST /:id/approve { comment? } → Justification */
  approve = async (req, res) => {
    res.json(await this.#service.approve(req.params.id, AuthGuard.actor(req), req.body.comment));
  };

  /** POST /:id/reject { comment } → Justification */
  reject = async (req, res) => {
    res.json(await this.#service.reject(req.params.id, AuthGuard.actor(req), req.body.comment));
  };

  /** GET /:id/document → the file (student who submitted it, or a professor of the course) */
  document = async (req, res) => {
    const { name, type, data } = await this.#service.getDocument(req.params.id, AuthGuard.currentUser(req));
    res.set({
      'Content-Type': type,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
      // The file never runs as a page of this site, even if opened directly.
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    });
    res.send(Buffer.from(data));
  };
}
