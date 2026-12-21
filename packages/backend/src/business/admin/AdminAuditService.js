/**
 * The audit log as the admin area offers it. presentation/admin may only call business/admin
 * (the layering rule), so this thin Facade passes the search on to the shared AuditService.
 */
export class AdminAuditService {
  #audit;

  /** @param {import('../audit/AuditService.js').AuditService} audit */
  constructor(audit) {
    this.#audit = audit;
  }

  search(filter) {
    return this.#audit.search(filter);
  }
}
