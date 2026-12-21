import { InvalidInputError } from '../../common/errors/domain-errors.js';

/**
 * Records who did what (logins, admin changes, manual attendance edits, justification decisions)
 * and lets the admin search it. Every area gets this service injected; none writes the table itself.
 */
export class AuditService {
  static #MAX_PAGE_SIZE = 100;

  #repository;

  /** @param {import('../../data/audit/AuditRepository.js').AuditRepository} repository */
  constructor(repository) {
    this.#repository = repository;
  }

  /**
   * Writes one entry. A failing audit write is logged but never undoes or blocks the action
   * that was already done (the action matters more than its log entry).
   * @param {object} entry
   * @param {string} entry.action one of AuditAction (or another "<area>.<what>" name)
   * @param {string | null} [entry.actorId] the user who did it; null for the system or an unknown user
   * @param {string | null} [entry.entityType] e.g. 'User', 'AttendanceRecord'
   * @param {string | null} [entry.entityId]
   * @param {object | null} [entry.details] what changed (never a password or token)
   * @param {string | null} [entry.ip]
   */
  async record({ action, actorId = null, entityType = null, entityId = null, details = null, ip = null }) {
    try {
      await this.#repository.create({ action, actorId, entityType, entityId, details, ip });
    } catch (err) {
      console.error('Audit log write failed:', action, err);
    }
  }

  /**
   * One page of entries, newest first.
   * @param {{actorId?: string, action?: string, entityType?: string, entityId?: string,
   *          from?: Date, to?: Date, page?: number, pageSize?: number}} filter
   */
  async search({ page = 1, pageSize = 50, ...filter } = {}) {
    if (!Number.isInteger(page) || page < 1) throw new InvalidInputError('Faqja nuk është e vlefshme.');
    const take = Math.min(Math.max(1, pageSize), AuditService.#MAX_PAGE_SIZE);
    const { total, entries } = await this.#repository.find({ ...filter, skip: (page - 1) * take, take });
    return { total, page, pageSize: take, entries };
  }
}
