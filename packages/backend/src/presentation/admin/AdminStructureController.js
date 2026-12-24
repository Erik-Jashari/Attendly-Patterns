import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';

const name = (max) => z.string().trim().min(1, 'Emri është i detyrueshëm.').max(max);
const id = z.string().min(1, 'Zgjidhni një vlerë nga lista.').max(64);
const year = z.object({ number: z.number().int().min(1).max(6) });
const direction = z.object({ name: name(120) });

export const AdminStructureSchemas = Object.freeze({
  department: z.object({ name: name(120) }),
  createYear: year.extend({ departmentId: id }),
  updateYear: year,
  createDirection: direction.extend({ studyYearId: id }),
  updateDirection: direction,
  group: z.object({ name: name(30), locationId: id, studyYearId: id, directionId: z.string().max(64).nullish() }),
});

/** /api/admin/departments, /years, /directions and /groups */
export class AdminStructureController {
  #service;

  /** @param {import('../../business/admin/StructureAdminService.js').StructureAdminService} service */
  constructor(service) {
    this.#service = service;
  }

  listDepartments = async (_req, res) => {
    res.json(await this.#service.listDepartments());
  };

  createDepartment = async (req, res) => {
    res.status(201).json(await this.#service.saveDepartment(AuthGuard.actor(req), null, req.body));
  };

  updateDepartment = async (req, res) => {
    res.json(await this.#service.saveDepartment(AuthGuard.actor(req), req.params.id, req.body));
  };

  deleteDepartment = async (req, res) => {
    await this.#service.deleteDepartment(AuthGuard.actor(req), req.params.id);
    res.status(204).end();
  };

  createYear = async (req, res) => {
    res.status(201).json(await this.#service.createYear(AuthGuard.actor(req), req.body));
  };

  updateYear = async (req, res) => {
    res.json(await this.#service.updateYear(AuthGuard.actor(req), req.params.id, req.body));
  };

  deleteYear = async (req, res) => {
    await this.#service.deleteYear(AuthGuard.actor(req), req.params.id);
    res.status(204).end();
  };

  createDirection = async (req, res) => {
    res.status(201).json(await this.#service.createDirection(AuthGuard.actor(req), req.body));
  };

  updateDirection = async (req, res) => {
    res.json(await this.#service.updateDirection(AuthGuard.actor(req), req.params.id, req.body));
  };

  deleteDirection = async (req, res) => {
    await this.#service.deleteDirection(AuthGuard.actor(req), req.params.id);
    res.status(204).end();
  };

  listGroups = async (_req, res) => {
    res.json(await this.#service.listGroups());
  };

  createGroup = async (req, res) => {
    res.status(201).json(await this.#service.saveGroup(AuthGuard.actor(req), null, req.body));
  };

  updateGroup = async (req, res) => {
    res.json(await this.#service.saveGroup(AuthGuard.actor(req), req.params.id, req.body));
  };

  deleteGroup = async (req, res) => {
    await this.#service.deleteGroup(AuthGuard.actor(req), req.params.id);
    res.status(204).end();
  };
}
