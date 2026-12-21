import { MANUAL_STATUSES } from '@attendly/shared';
import { z } from 'zod';

const note = z.string().trim().min(3, 'Shkruani një shënim (të paktën 3 shkronja).').max(300);
const status = z.enum(MANUAL_STATUSES);

/** Shapes of the request bodies (checked by validateBody before the controller runs). */
export const AttendanceSchemas = Object.freeze({
  scan: z.object({
    token: z.string().trim().min(1, 'Mungon kodi QR.').max(200),
    // Random id the browser keeps in localStorage (hashed by the service, never stored as is).
    deviceId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, 'Identifikuesi i pajisjes nuk vlen.').optional(),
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
});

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

  /** POST /scan { token, deviceId?, location? } → 201 record */
  scan = async (req, res) => {
    const { token, deviceId, location } = req.body;
    // The student id always comes from the logged-in user, never from the request body.
    const studentId = this.#authGuard.currentUser(req).id;
    const record = await this.#service.scan(token, studentId, { deviceId, location, ip: req.ip ?? null });
    res.status(201).json(record);
  };

  myAttendance = async (req, res) => {
    res.json(await this.#service.getStudentRecords(this.#authGuard.currentUser(req).id));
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
}
