import { Database } from '../../common/database/prisma.client.js';

/** What the admin sees of a user: never the password hash or the 2FA secret. */
const USER_FIELDS = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
  isActive: true,
  studentNumber: true,
  program: true,
  yearOfStudy: true,
  homeGroupId: true,
  homeGroup: {
    select: {
      id: true,
      name: true,
      location: { select: { name: true } },
      direction: { select: { name: true } },
      studyYear: { select: { number: true } },
    },
  },
  paymentOverdue: true,
  staffType: true,
  title: true,
  department: true,
  departmentId: true,
  departmentOf: { select: { id: true, name: true } },
  mustChangePassword: true,
  lockedUntil: true,
  lastLoginAt: true,
  totpEnabled: true,
  passwordHash: true, // only to compute hasPassword below, then removed
  identities: { select: { provider: true, email: true, linkedAt: true, lastLoginAt: true } },
};

function toAdminView({ passwordHash, ...user }) {
  return { ...user, hasPassword: Boolean(passwordHash) };
}

/** Users as the admin area manages them. */
export class AdminUserRepository {
  /**
   * @param {{search?: string, role?: string, active?: boolean, skip: number, take: number}} filter
   * @returns {Promise<{total: number, users: object[]}>}
   */
  async search({ search, role, active, skip, take }) {
    const contains = search ? { contains: search, mode: 'insensitive' } : undefined;
    const where = {
      role,
      isActive: active,
      OR: contains
        ? [{ firstName: contains }, { lastName: contains }, { email: contains }, { studentNumber: contains }]
        : undefined,
    };
    const db = Database.getClient();
    const [total, users] = await db.$transaction([
      db.user.count({ where }),
      db.user.findMany({ where, select: USER_FIELDS, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], skip, take }),
    ]);
    return { total, users: users.map(toAdminView) };
  }

  async findById(id) {
    const user = await Database.getClient().user.findUnique({ where: { id }, select: USER_FIELDS });
    return user && toAdminView(user);
  }

  /** Users that already have one of these emails or student numbers (import duplicates). */
  findExisting({ emails, studentNumbers }) {
    return Database.getClient().user.findMany({
      where: { OR: [{ email: { in: emails } }, { studentNumber: { in: studentNumbers } }] },
      select: { id: true, email: true, studentNumber: true },
    });
  }

  /** @returns {Promise<{id: string, studentNumber: string, paymentOverdue: boolean}[]>} */
  findStudentsByNumber(studentNumbers) {
    return Database.getClient().user.findMany({
      where: { role: 'STUDENT', studentNumber: { in: studentNumbers } },
      select: { id: true, studentNumber: true, paymentOverdue: true },
    });
  }

  /** @returns {Promise<number>} how many students really changed */
  async setPaymentOverdue(ids, paymentOverdue) {
    const { count } = await Database.getClient().user.updateMany({
      where: { id: { in: ids }, role: 'STUDENT', paymentOverdue: !paymentOverdue },
      data: { paymentOverdue },
    });
    return count;
  }

  async create(data) {
    return toAdminView(await Database.getClient().user.create({ data, select: USER_FIELDS }));
  }

  /** All or nothing: if one row fails, no user is created. */
  async createMany(rows) {
    const db = Database.getClient();
    const users = await db.$transaction(rows.map((data) => db.user.create({ data, select: USER_FIELDS })));
    return users.map(toAdminView);
  }

  async update(id, data) {
    return toAdminView(await Database.getClient().user.update({ where: { id }, data, select: USER_FIELDS }));
  }

  /** @returns {Promise<boolean>} false if the user had no such linked account */
  async deleteIdentity(userId, provider) {
    const { count } = await Database.getClient().userIdentity.deleteMany({ where: { userId, provider } });
    return count > 0;
  }
}
