import { MANUAL_STATUSES, ReviewStatus } from '@attendly/shared';
import { z } from 'zod';

const note = z.string().trim().min(3, 'Shkruani një shënim (të paktën 3 shkronja).').max(300);
const status = z.enum(MANUAL_STATUSES);

/** Shapes of the request bodies (checked by validateBody before the controller runs). */
export const AttendanceSchemas = Object.freeze({
  scan: z.object({
    token: z.string().trim().min(1, 'Mungon kodi QR.').max(200),
    // The phone's public key and its signature of the scan, base64url (checked by SignatureRule).
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/, 'Çelësi i pajisjes nuk vlen.').optional(),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/, 'Nënshkrimi nuk vlen.').optional(),
    // From POST /challenge (checked by ChallengeRule).
    challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Kërkesa e skanimit nuk vlen.').optional(),
    // From POST /passkey/register or /confirm (checked by UserVerificationRule).
    verification: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Konfirmimi nuk vlen.').nullish(),
    location: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        accuracy: z.number().min(0).max(1_000_000),
      })
      .nullish(),
  }),
  mark: z.object({ studentId: z.string().trim().min(1).max(60), status, note }),
  change: z.object({ status, note }),
  review: z.object({
    decision: z.enum([ReviewStatus.CONFIRMED, ReviewStatus.REJECTED]),
    note: z.string().trim().max(300).optional(), // required for REJECTED (checked by the service)
  }),
});

/** What a student may see of their record: not the risk points and reasons, which would help tune a cheat. */
function forStudent(record) {
  const visible = { ...record };
  delete visible.riskScore;
  delete visible.riskReasons;
  return visible;
}

/** Translates HTTP to IAttendanceService calls. No business rules here. */
export class AttendanceController {
  #service;
  #authGuard;

  /**
   * @param {import('../../business/attendance/IAttendanceService.js').IAttendanceService} service
   * @param {typeof import('../../common/auth/auth-guard.js').AuthGuard} authGuard
   */
  constructor(service, authGuard) {
    this.#service = service;
    this.#authGuard = authGuard;
  }

  /** POST /challenge → 201 { challenge, expiresAt } */
  challenge = async (req, res) => {
    res.status(201).json(this.#service.issueChallenge(this.#authGuard.currentUser(req).id));
  };

  /** POST /scan { token, challenge?, publicKey?, signature?, verification?, location? } → 201 record */
  scan = async (req, res) => {
    const { token, challenge, publicKey, signature, verification, location } = req.body;
    // The student id always comes from the logged-in user, never from the request body.
    const studentId = this.#authGuard.currentUser(req).id;
    const origin = { challenge, publicKey, signature, verification, location, ip: req.ip ?? null };
    const record = await this.#service.scan(token, studentId, origin);
    res.status(201).json(forStudent(record));
  };

  myAttendance = async (req, res) => {
    const records = await this.#service.getStudentRecords(this.#authGuard.currentUser(req).id);
    res.json(records.map(forStudent));
  };

  /** GET /payment → { paymentOverdue }, only about the logged-in student */
  payment = async (req, res) => {
    res.json({ paymentOverdue: await this.#service.isPaymentOverdue(this.#authGuard.currentUser(req).id) });
  };

  sessionRecords = async (req, res) => {
    const professorId = this.#authGuard.currentUser(req).id;
    res.json(await this.#service.getSessionRecords(req.params.id, professorId));
  };

  /** GET /sessions/:id/roster → [{ student, record | null }] */
  roster = async (req, res) => {
    const professorId = this.#authGuard.currentUser(req).id;
    res.json(await this.#service.getSessionRoster(req.params.id, professorId));
  };

  /** GET /sessions/:id/flagged → flagged scan attempts, newest first */
  flagged = async (req, res) => {
    const professorId = this.#authGuard.currentUser(req).id;
    res.json(await this.#service.getFlaggedAttempts(req.params.id, professorId));
  };

  /** POST /sessions/:id/records { studentId, status, note } → 201 record */
  mark = async (req, res) => {
    const { studentId, status, note } = req.body;
    const actor = this.#authGuard.actor(req);
    res.status(201).json(await this.#service.markManually(req.params.id, studentId, status, note, actor));
  };

  /** PATCH /records/:id { status, note } → 200 record */
  change = async (req, res) => {
    const { status, note } = req.body;
    res.json(await this.#service.changeStatus(req.params.id, status, note, this.#authGuard.actor(req)));
  };

  /** POST /records/:id/review { decision, note? } → 200 record */
  review = async (req, res) => {
    const { decision, note } = req.body;
    res.json(await this.#service.reviewRecord(req.params.id, decision, note, this.#authGuard.actor(req)));
  };
}
