import { Database } from '../../common/database/prisma.client.js';

const LIST_FIELDS = { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true };

/** Notifications, and the little user data (shared) needed to deliver them. */
export class NotificationsRepository {
  get #db() {
    return Database.getClient();
  }

  /** @param {{userId: string, type: string, title: string, body: string, link: string | null}[]} rows */
  async createMany(rows) {
    if (rows.length === 0) return 0;
    const { count } = await this.#db.notification.createMany({ data: rows });
    return count;
  }

  /** Newest first. */
  findForUser(userId, take) {
    return this.#db.notification.findMany({
      where: { userId },
      select: LIST_FIELDS,
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  countUnread(userId) {
    return this.#db.notification.count({ where: { userId, readAt: null } });
  }

  /** @returns false if the notification does not exist or belongs to someone else */
  async markRead(id, userId, at) {
    // Already read keeps its first readAt; it still counts as found.
    const found = await this.#db.notification.count({ where: { id, userId } });
    if (found === 0) return false;
    await this.#db.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: at } });
    return true;
  }

  async markAllRead(userId, at) {
    await this.#db.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: at } });
  }

  /** Who of these users is active and wants emails (shared User data). */
  findEmailRecipients(userIds) {
    return this.#db.user.findMany({
      where: { id: { in: userIds }, isActive: true, emailNotifications: true },
      select: { id: true, email: true, firstName: true },
    });
  }

  async getEmailPreference(userId) {
    const user = await this.#db.user.findUnique({ where: { id: userId }, select: { emailNotifications: true } });
    return user?.emailNotifications ?? false;
  }

  async setEmailPreference(userId, enabled) {
    await this.#db.user.update({ where: { id: userId }, data: { emailNotifications: enabled } });
  }

  /**
   * The active students of a course (shared Enrollment data) with one of these home groups; without
   * groups, all of them. E.g. to tell them a session is cancelled.
   */
  async findEnrolledStudentIds(courseId, groupIds) {
    const homeGroupId = groupIds.length > 0 ? { in: groupIds } : undefined;
    const rows = await this.#db.enrollment.findMany({
      where: { courseId, status: 'ACTIVE', student: { isActive: true, homeGroupId } },
      select: { studentId: true },
    });
    return rows.map((row) => row.studentId);
  }
}
