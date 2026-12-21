import { Database } from '../../common/database/prisma.client.js';

/** The append-only audit log: entries are created and read, never changed or deleted. */
export class AuditRepository {
  /**
   * @param {{actorId: string|null, action: string, entityType: string|null, entityId: string|null,
   *          details: object|null, ip: string|null}} entry
   */
  create(entry) {
    return Database.getClient().auditLog.create({ data: entry });
  }

  /**
   * Newest first, with the actor's name.
   * @param {{actorId?: string, action?: string, entityType?: string, entityId?: string,
   *          from?: Date, to?: Date, skip: number, take: number}} filter
   * @returns {Promise<{total: number, entries: object[]}>}
   */
  async find({ actorId, action, entityType, entityId, from, to, skip, take }) {
    const where = {
      actorId,
      entityType,
      entityId,
      action: action ? { startsWith: action } : undefined,
      createdAt: from || to ? { gte: from, lte: to } : undefined,
    };
    const db = Database.getClient();
    const [total, entries] = await db.$transaction([
      db.auditLog.count({ where }),
      db.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { actor: { select: { id: true, firstName: true, lastName: true, email: true, role: true } } },
      }),
    ]);
    return { total, entries };
  }
}
