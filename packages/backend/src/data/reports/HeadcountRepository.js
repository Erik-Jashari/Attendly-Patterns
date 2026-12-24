import { Database } from '../../common/database/prisma.client.js';

/** Stores the professor's last count of each session. */
export class HeadcountRepository {
  #db;

  /** @param {import('@prisma/client').PrismaClient} [db] */
  constructor(db = Database.getClient()) {
    this.#db = db;
  }

  /** @returns {Promise<{ people: number, marked: number, countedAt: Date } | null>} */
  find(sessionId) {
    return this.#db.headcount.findUnique({
      where: { sessionId },
      select: { people: true, marked: true, countedAt: true },
    });
  }

  /** A new count replaces the previous one (the audit log keeps them all). */
  async save(sessionId, { people, marked, countedAt }) {
    const count = { people, marked, countedAt };
    await this.#db.headcount.upsert({ where: { sessionId }, create: { sessionId, ...count }, update: count });
  }
}
