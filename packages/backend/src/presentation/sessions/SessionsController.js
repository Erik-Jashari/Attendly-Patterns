import { AbsenceLimitType, SecurityLevel } from '@attendly/shared';
import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { SessionEventStream } from './SessionEventStream.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isoDay = z.string().regex(ISO_DATE, 'Data duhet të jetë VVVV-MM-DD.');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Ora duhet të jetë OO:MM.');
const id = z.string().trim().min(1).max(60);
const groupIds = z.array(id).max(50).default([]); // none = the whole course

/** Shapes of the request bodies and query strings (checked by validateBody / validateQuery). */
export const SessionsSchemas = Object.freeze({
  cancel: z.object({ reason: z.string().trim().min(3, 'Shkruani arsyen.').max(300) }),
  extend: z.object({ minutes: z.number().int().min(5).max(120) }),
  list: z.object({ courseId: id.optional(), from: isoDay, to: isoDay }),
  create: z.object({ courseId: id, professorId: id, roomId: id, date: isoDay, startTime: hhmm, endTime: hhmm, groupIds }),
  timetableQuery: z.object({ semesterId: id }),
  slot: z.object({
    semesterId: id.optional(),
    courseId: id,
    professorId: id,
    roomId: id,
    weekday: z.number().int().min(1).max(7),
    startTime: hhmm,
    endTime: hhmm,
    groupIds,
  }),
  move: z.object({
    weekday: z.number().int().min(1).max(7),
    startTime: hhmm,
    endTime: hhmm,
    roomId: id,
    from: isoDay, // any day of the first week
    weeks: z.number().int().min(1).max(53).nullable().default(null), // null = the rest of the semester
  }),
  courseSecurity: z.object({
    level: z.enum(Object.values(SecurityLevel)),
    overrides: z.record(z.string(), z.union([z.boolean(), z.number(), z.string(), z.null()])).default({}),
    absenceLimit: z.enum(Object.values(AbsenceLimitType)).optional(), // left out = stays as it is
    ownMaxAbsences: z.number().int().min(0).max(100).nullish(), // only with OWN
  }),
});

/**
 * Translates HTTP to ISessionsService calls and back to JSON. No business rules and no
 * database access here; errors are thrown by the service and turned into HTTP by errorHandler
 * (Express 5 forwards errors of async handlers by itself, so there is no try/catch).
 */
export class SessionsController {
  #service;
  #hub;

  /**
   * @param {import('../../business/sessions/ISessionsService.js').ISessionsService} service
   * @param {import('../../common/realtime/EventHub.js').EventHub | null} [hub] live events (SSE)
   */
  constructor(service, hub = null) {
    this.#service = service;
    this.#hub = hub;
  }

  /** GET /api/sessions/mine?date=YYYY-MM-DD → 200 ClassSession[] */
  listMine = async (req, res) => {
    const professorId = AuthGuard.currentUser(req).id;
    const query = req.query.date;
    // A badly formatted date becomes an Invalid Date; the service rejects it (InvalidInputError → 400).
    const date = typeof query === 'string' && ISO_DATE.test(query) ? new Date(query) : new Date(NaN);
    res.json(await this.#service.getSessionsForProfessor(professorId, date));
  };

  /** GET /api/sessions/:id → 200 ClassSession */
  get = async (req, res) => {
    res.json(await this.#service.getSession(req.params.id));
  };

  /** POST /api/sessions/:id/open → 200 ClassSession */
  open = async (req, res) => {
    const professorId = AuthGuard.currentUser(req).id;
    res.json(await this.#service.openSession(req.params.id, professorId));
  };

  /** POST /api/sessions/:id/close → 204 */
  close = async (req, res) => {
    const professorId = AuthGuard.currentUser(req).id;
    await this.#service.closeSession(req.params.id, professorId);
    res.status(204).end();
  };

  /** POST /api/sessions/:id/cancel { reason } → 200 ClassSession (professor of the session or admin) */
  cancel = async (req, res) => {
    res.json(await this.#service.cancelSession(req.params.id, AuthGuard.actor(req), req.body.reason));
  };

  /** POST /api/sessions/:id/extend { minutes } → 200 ClassSession */
  extend = async (req, res) => {
    const professorId = AuthGuard.currentUser(req).id;
    res.json(await this.#service.extendSession(req.params.id, professorId, req.body.minutes));
  };

  /**
   * GET /api/sessions/:id/events → text/event-stream of the session's live events
   * (state, token, attendance, flagged). Only the session's professor; checked before the stream starts,
   * so a wrong session still gets a normal JSON error.
   */
  events = async (req, res) => {
    const professorId = AuthGuard.currentUser(req).id;
    const session = await this.#service.getOwnSession(req.params.id, professorId);
    const stream = new SessionEventStream({ res, hub: this.#hub, service: this.#service, session, professorId });
    res.on('close', () => stream.close());
    await stream.start();
  };

  /** GET /api/sessions/:id/qr → 200 { value, expiresAt, seconds } (only the session's professor) */
  currentQr = async (req, res) => {
    const token = await this.#service.getCurrentToken(req.params.id, AuthGuard.currentUser(req).id);
    res.json({ value: token.qrText(), expiresAt: token.expiresAt(), seconds: token.lifetime });
  };

  /** POST /api/sessions/:id/second-check → 200 ClassSession (starts it now) */
  startSecondCheck = async (req, res) => {
    res.json(await this.#service.startSecondCheck(req.params.id, AuthGuard.currentUser(req).id));
  };

  /** GET /api/sessions/:id/second-check → 200 { studentIds } of those who confirmed */
  secondCheck = async (req, res) => {
    res.json(await this.#service.getSecondCheck(req.params.id, AuthGuard.currentUser(req).id));
  };

  /** GET /api/sessions/security → 200 the professor's courses with their scanning rules */
  listSecurities = async (req, res) => {
    res.json(await this.#service.getCourseSecurities(AuthGuard.currentUser(req).id));
  };

  /** PUT /api/sessions/security/:courseId { level, overrides, absenceLimit?, ownMaxAbsences? } → 200 (professor of the course or admin) */
  saveSecurity = async (req, res) => {
    res.json(await this.#service.saveCourseSecurity(AuthGuard.actor(req), req.params.courseId, req.body));
  };

  // ---------- admin ----------

  /** GET /api/sessions?from=&to=&courseId= → 200 ClassSession[] */
  list = async (req, res) => {
    const { courseId, from, to } = req.validQuery;
    res.json(await this.#service.listSessions({ courseId, from: new Date(from), to: new Date(to) }));
  };

  /** POST /api/sessions { courseId, professorId, roomId, date, startTime, endTime, groupIds } → 201 ClassSession */
  create = async (req, res) => {
    res.status(201).json(await this.#service.createSession(AuthGuard.actor(req), req.body));
  };

  /** GET /api/sessions/timetable?semesterId= → 200 slot[] */
  listTimetable = async (req, res) => {
    res.json(await this.#service.listTimetable(req.validQuery.semesterId));
  };

  /** POST /api/sessions/timetable → 201 slot */
  createSlot = async (req, res) => {
    const { semesterId, ...data } = req.body;
    res.status(201).json(await this.#service.saveTimetableSlot(AuthGuard.actor(req), null, semesterId, data));
  };

  /** PUT /api/sessions/timetable/:slotId → 200 slot (a slot stays in its semester) */
  updateSlot = async (req, res) => {
    res.json(await this.#service.saveTimetableSlot(AuthGuard.actor(req), req.params.slotId, null, req.body));
  };

  /** DELETE /api/sessions/timetable/:slotId → 200 { removedSessions } */
  deleteSlot = async (req, res) => {
    res.json(await this.#service.deleteTimetableSlot(AuthGuard.actor(req), req.params.slotId));
  };

  /** POST /api/sessions/timetable/:slotId/move { weekday, startTime, endTime, roomId, from, weeks } → 200 slot */
  moveSlot = async (req, res) => {
    res.json(await this.#service.moveTimetableSlot(AuthGuard.actor(req), req.params.slotId, req.body));
  };
}
