import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data duhet të jetë VVVV-MM-DD.');

export const AdminCampusSchemas = Object.freeze({
  location: z.object({
    name: z.string().trim().min(1, 'Emri është i detyrueshëm.').max(80),
    groupPrefix: z.string().trim().max(10).nullish(),
    latitude: z.number().min(-90).max(90).nullish(),
    longitude: z.number().min(-180).max(180).nullish(),
    radiusMeters: z.number().int().min(10).max(1000).optional(),
  }),
  room: z.object({
    name: z.string().trim().min(1, 'Emri është i detyrueshëm.').max(40),
    locationId: z.string().min(1, 'Zgjidhni lokacionin.').max(60),
    capacity: z.number().int().min(1).max(2000).nullish(),
  }),
  semester: z.object({
    name: z.string().trim().min(1, 'Emri është i detyrueshëm.').max(60),
    startDate: isoDay,
    endDate: isoDay,
    teachingWeeks: z.number().int().min(1).max(53).optional(),
    holidays: z.array(isoDay).max(120).optional(),
  }),
  audit: z.object({
    action: z.string().max(60).optional(),
    actorId: z.string().max(60).optional(),
    entityType: z.string().max(40).optional(),
    entityId: z.string().max(60).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  }),
});

/** /api/admin/locations, /api/admin/rooms, /api/admin/semesters and /api/admin/audit */
export class AdminCampusController {
  #campus;
  #audit;

  /**
   * @param {import('../../business/admin/CampusAdminService.js').CampusAdminService} campus
   * @param {import('../../business/admin/AdminAuditService.js').AdminAuditService} audit
   */
  constructor(campus, audit) {
    this.#campus = campus;
    this.#audit = audit;
  }

  listLocations = async (_req, res) => {
    res.json(await this.#campus.listLocations());
  };

  createLocation = async (req, res) => {
    res.status(201).json(await this.#campus.saveLocation(AuthGuard.actor(req), null, req.body));
  };

  updateLocation = async (req, res) => {
    res.json(await this.#campus.saveLocation(AuthGuard.actor(req), req.params.id, req.body));
  };

  deleteLocation = async (req, res) => {
    await this.#campus.deleteLocation(AuthGuard.actor(req), req.params.id);
    res.status(204).end();
  };

  listRooms = async (_req, res) => {
    res.json(await this.#campus.listRooms());
  };

  createRoom = async (req, res) => {
    res.status(201).json(await this.#campus.saveRoom(AuthGuard.actor(req), null, req.body));
  };

  updateRoom = async (req, res) => {
    res.json(await this.#campus.saveRoom(AuthGuard.actor(req), req.params.id, req.body));
  };

  deleteRoom = async (req, res) => {
    await this.#campus.deleteRoom(AuthGuard.actor(req), req.params.id);
    res.status(204).end();
  };

  listSemesters = async (_req, res) => {
    res.json(await this.#campus.listSemesters());
  };

  createSemester = async (req, res) => {
    res.status(201).json(await this.#campus.saveSemester(AuthGuard.actor(req), null, req.body));
  };

  updateSemester = async (req, res) => {
    res.json(await this.#campus.saveSemester(AuthGuard.actor(req), req.params.id, req.body));
  };

  deleteSemester = async (req, res) => {
    await this.#campus.deleteSemester(AuthGuard.actor(req), req.params.id);
    res.status(204).end();
  };

  /** GET ?action=auth.&from=&to=&page= → {total, page, pageSize, entries[]} */
  searchAudit = async (req, res) => {
    res.json(await this.#audit.search(req.validQuery));
  };
}
