import { Database } from '../../common/database/prisma.client.js';

const GROUP_INCLUDE = Object.freeze({
  location: { select: { id: true, name: true } },
  studyYear: { select: { id: true, number: true, department: { select: { id: true, name: true } } } },
  direction: { select: { id: true, name: true } },
  _count: { select: { students: true } },
});

/** Departments with their years and directions, and the groups of students. */
export class AdminStructureRepository {
  get #db() {
    return Database.getClient();
  }

  // ---------- departments ----------

  /** Every department with its years, and each year with its directions; with the number of groups. */
  listDepartments() {
    return this.#db.department.findMany({
      orderBy: { name: 'asc' },
      include: {
        years: {
          orderBy: { number: 'asc' },
          include: {
            _count: { select: { groups: true } },
            directions: { orderBy: { name: 'asc' }, include: { _count: { select: { groups: true } } } },
          },
        },
      },
    });
  }

  findDepartment(id) {
    return this.#db.department.findUnique({ where: { id } });
  }

  findDepartmentByName(name) {
    return this.#db.department.findUnique({ where: { name } });
  }

  createDepartment(data) {
    return this.#db.department.create({ data });
  }

  updateDepartment(id, data) {
    return this.#db.department.update({ where: { id }, data });
  }

  deleteDepartment(id) {
    return this.#db.department.delete({ where: { id } });
  }

  // ---------- years ----------

  findYear(id) {
    return this.#db.studyYear.findUnique({ where: { id } });
  }

  findYearByNumber(departmentId, number) {
    return this.#db.studyYear.findUnique({ where: { departmentId_number: { departmentId, number } } });
  }

  createYear(data) {
    return this.#db.studyYear.create({ data });
  }

  updateYear(id, data) {
    return this.#db.studyYear.update({ where: { id }, data });
  }

  deleteYear(id) {
    return this.#db.studyYear.delete({ where: { id } });
  }

  // ---------- directions ----------

  findDirection(id) {
    return this.#db.direction.findUnique({ where: { id } });
  }

  findDirectionByName(studyYearId, name) {
    return this.#db.direction.findUnique({ where: { studyYearId_name: { studyYearId, name } } });
  }

  createDirection(data) {
    return this.#db.direction.create({ data });
  }

  updateDirection(id, data) {
    return this.#db.direction.update({ where: { id }, data });
  }

  deleteDirection(id) {
    return this.#db.direction.delete({ where: { id } });
  }

  // ---------- groups ----------

  /** By location, year and name. */
  listGroups() {
    return this.#db.studyGroup.findMany({
      orderBy: [
        { location: { name: 'asc' } },
        { studyYear: { department: { name: 'asc' } } },
        { studyYear: { number: 'asc' } },
        { name: 'asc' },
      ],
      include: GROUP_INCLUDE,
    });
  }

  /** @returns {Promise<number>} how many of these groups exist */
  countGroups(ids) {
    return this.#db.studyGroup.count({ where: { id: { in: ids } } });
  }

  /** Every group with one of these names, whatever the case, with its location and year. */
  findGroupsByNames(names) {
    return this.#db.studyGroup.findMany({
      where: { OR: names.map((name) => ({ name: { equals: name, mode: 'insensitive' } })) },
      include: GROUP_INCLUDE,
    });
  }

  findGroup(id) {
    return this.#db.studyGroup.findUnique({ where: { id } });
  }

  /** A group name is unique only inside one year at one location. */
  findGroupByName(locationId, studyYearId, name) {
    return this.#db.studyGroup.findUnique({
      where: { locationId_studyYearId_name: { locationId, studyYearId, name } },
    });
  }

  createGroup(data) {
    return this.#db.studyGroup.create({ data, include: GROUP_INCLUDE });
  }

  updateGroup(id, data) {
    return this.#db.studyGroup.update({ where: { id }, data, include: GROUP_INCLUDE });
  }

  deleteGroup(id) {
    return this.#db.studyGroup.delete({ where: { id } });
  }
}
