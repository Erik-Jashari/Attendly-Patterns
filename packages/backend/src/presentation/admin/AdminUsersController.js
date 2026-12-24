import { StaffType, UserRole } from '@attendly/shared';
import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';

const text = (max) => z.string().trim().max(max);
const optional = (max) => text(max).nullish();
const role = z.enum(Object.values(UserRole));

const userFields = {
  firstName: text(80).min(1, 'Emri është i detyrueshëm.'),
  lastName: text(80).min(1, 'Mbiemri është i detyrueshëm.'),
  email: text(254).min(3, 'Email-i është i detyrueshëm.'),
  studentNumber: optional(40),
  program: optional(120),
  yearOfStudy: z.number().int().min(1).max(6).nullish(),
  homeGroupId: optional(64),
  paymentOverdue: z.boolean().optional(),
  staffType: z.enum(Object.values(StaffType)).optional(),
  title: optional(40),
  department: optional(120),
  departmentId: optional(64),
};

export const AdminUserSchemas = Object.freeze({
  list: z.object({
    search: z.string().max(100).optional(),
    role: role.optional(),
    active: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  }),
  create: z.object({ ...userFields, role, withPassword: z.boolean().default(true) }),
  update: z.object(userFields).partial(),
  importQuery: z.object({ passwords: z.enum(['true', 'false']).default('false') }),
  paymentQuery: z.object({ overdue: z.enum(['true', 'false']), preview: z.enum(['true', 'false']).default('true') }),
});

/** /api/admin/users */
export class AdminUsersController {
  #service;

  /** @param {import('../../business/admin/UserAdminService.js').UserAdminService} service */
  constructor(service) {
    this.#service = service;
  }

  list = async (req, res) => {
    res.json(await this.#service.list(req.validQuery));
  };

  get = async (req, res) => {
    res.json(await this.#service.get(req.params.id));
  };

  /** POST {…, withPassword} → 201 {user, temporaryPassword} (the password is shown only now) */
  create = async (req, res) => {
    const { withPassword, ...data } = req.body;
    res.status(201).json(await this.#service.create(AuthGuard.actor(req), data, { withPassword }));
  };

  update = async (req, res) => {
    res.json(await this.#service.update(AuthGuard.actor(req), req.params.id, req.body));
  };

  activate = async (req, res) => {
    res.json(await this.#service.setActive(AuthGuard.actor(req), req.params.id, true));
  };

  deactivate = async (req, res) => {
    res.json(await this.#service.setActive(AuthGuard.actor(req), req.params.id, false));
  };

  resetPassword = async (req, res) => {
    res.json(await this.#service.resetPassword(AuthGuard.actor(req), req.params.id));
  };

  unlock = async (req, res) => {
    res.json(await this.#service.unlock(AuthGuard.actor(req), req.params.id));
  };

  resetDevice = async (req, res) => {
    res.json(await this.#service.resetDevice(AuthGuard.actor(req), req.params.id));
  };

  /** POST /users/:id/reset-mfa → the user, 2FA off (the phone was lost) */
  resetMfa = async (req, res) => {
    res.json(await this.#service.resetMfa(AuthGuard.actor(req), req.params.id));
  };

  unlinkIdentity = async (req, res) => {
    const provider = String(req.params.provider).toUpperCase();
    res.json(await this.#service.unlinkIdentity(AuthGuard.actor(req), req.params.id, provider));
  };

  /** POST text/csv (?overdue=true|false&preview=false) → {changed, unchanged, errors[]}; saves only with preview=false */
  importPaymentMarks = async (req, res) => {
    if (typeof req.body !== 'string' || !req.body.trim()) {
      res.status(400).json({ error: 'Dërgoni skedarin CSV.' });
      return;
    }
    const { overdue, preview } = req.validQuery;
    const options = { overdue: overdue === 'true', preview: preview === 'true' };
    res.json(await this.#service.importPaymentMarks(AuthGuard.actor(req), req.body, options));
  };

  /** POST text/csv (?passwords=true) → {created, errors[], credentials[]} */
  importStudents = async (req, res) => {
    if (typeof req.body !== 'string' || !req.body.trim()) {
      res.status(400).json({ error: 'Dërgoni skedarin CSV.' });
      return;
    }
    const withPasswords = req.validQuery.passwords === 'true';
    res.json(await this.#service.importStudents(AuthGuard.actor(req), req.body, { withPasswords }));
  };
}
