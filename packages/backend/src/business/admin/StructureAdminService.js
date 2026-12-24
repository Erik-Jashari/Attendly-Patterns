import { InvalidInputError, InvalidStateError, NotFoundError } from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';

const MAX_YEAR = 6;

/**
 * How the university is organised: departments → years → directions, and the groups of students.
 * A group is at one location, in one year, and in one of the year's directions or in none.
 * Its name says nothing certain about its location ("GPZ1" also starts with "GP"), so nothing is read from it.
 * Whatever is in use cannot be deleted: the database refuses it.
 */
export class StructureAdminService {
  #structure;
  #campus;
  #audit;

  /**
   * @param {object} deps
   * @param {import('../../data/admin/AdminStructureRepository.js').AdminStructureRepository} deps.structure
   * @param {import('../../data/admin/AdminCampusRepository.js').AdminCampusRepository} deps.campus
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   */
  constructor({ structure, campus, audit }) {
    this.#structure = structure;
    this.#campus = campus;
    this.#audit = audit;
  }

  // ---------- departments ----------

  /** @returns departments → years → directions, with the number of groups of each year and direction */
  async listDepartments() {
    const withCount = ({ _count, ...row }) => ({ ...row, groupCount: _count.groups });
    const departments = await this.#structure.listDepartments();
    return departments.map((department) => ({
      ...department,
      years: department.years.map((year) => ({ ...withCount(year), directions: year.directions.map(withCount) })),
    }));
  }

  /** Pre: unique name. `departmentId` null = new department. */
  async saveDepartment(actor, departmentId, data) {
    const fields = { name: requiredName(data.name, 'Emri i departamentit') };
    if (departmentId) await this.#department(departmentId);
    const same = await this.#structure.findDepartmentByName(fields.name);
    if (same && same.id !== departmentId) throw new InvalidStateError(`Departamenti ${fields.name} ekziston tashmë.`);

    const department = departmentId
      ? await this.#structure.updateDepartment(departmentId, fields)
      : await this.#structure.createDepartment(fields);
    await this.#record(actor, AuditAction.DEPARTMENT_SAVED, 'Department', department.id, fields);
    return department;
  }

  async deleteDepartment(actor, departmentId) {
    const { name } = await this.#department(departmentId);
    await refuseIfUsed(
      () => this.#structure.deleteDepartment(departmentId),
      'Departamenti ka vite ose profesorë dhe nuk mund të fshihet.',
    );
    await this.#record(actor, AuditAction.DEPARTMENT_DELETED, 'Department', departmentId, { name });
  }

  // ---------- years ----------

  /** Pre: the department exists and does not have this year yet. */
  async createYear(actor, { departmentId, number }) {
    await this.#department(departmentId);
    return this.#saveYear(actor, null, departmentId, number);
  }

  async updateYear(actor, yearId, { number }) {
    const { departmentId } = await this.#year(yearId);
    return this.#saveYear(actor, yearId, departmentId, number);
  }

  async #saveYear(actor, yearId, departmentId, number) {
    if (!Number.isInteger(number) || number < 1 || number > MAX_YEAR) {
      throw new InvalidInputError(`Viti duhet të jetë 1–${MAX_YEAR}.`);
    }
    const same = await this.#structure.findYearByNumber(departmentId, number);
    if (same && same.id !== yearId) throw new InvalidStateError(`Viti ${number} ekziston tashmë në këtë departament.`);

    const year = yearId
      ? await this.#structure.updateYear(yearId, { number })
      : await this.#structure.createYear({ departmentId, number });
    await this.#record(actor, AuditAction.STUDY_YEAR_SAVED, 'StudyYear', year.id, { departmentId, number });
    return year;
  }

  async deleteYear(actor, yearId) {
    const { departmentId, number } = await this.#year(yearId);
    await refuseIfUsed(
      () => this.#structure.deleteYear(yearId),
      'Viti ka drejtime ose grupe dhe nuk mund të fshihet.',
    );
    await this.#record(actor, AuditAction.STUDY_YEAR_DELETED, 'StudyYear', yearId, { departmentId, number });
  }

  // ---------- directions ----------

  /** Pre: the year exists and has no other direction with this name. */
  async createDirection(actor, { studyYearId, name }) {
    await this.#year(studyYearId);
    return this.#saveDirection(actor, null, studyYearId, name);
  }

  /** Only the name changes: a direction stays in its year, because its groups are in that year. */
  async updateDirection(actor, directionId, { name }) {
    const { studyYearId } = await this.#direction(directionId);
    return this.#saveDirection(actor, directionId, studyYearId, name);
  }

  async #saveDirection(actor, directionId, studyYearId, value) {
    const name = requiredName(value, 'Emri i drejtimit');
    const same = await this.#structure.findDirectionByName(studyYearId, name);
    if (same && same.id !== directionId) throw new InvalidStateError(`Drejtimi ${name} ekziston tashmë në këtë vit.`);

    const direction = directionId
      ? await this.#structure.updateDirection(directionId, { name })
      : await this.#structure.createDirection({ studyYearId, name });
    await this.#record(actor, AuditAction.DIRECTION_SAVED, 'Direction', direction.id, { studyYearId, name });
    return direction;
  }

  async deleteDirection(actor, directionId) {
    const { studyYearId, name } = await this.#direction(directionId);
    await refuseIfUsed(() => this.#structure.deleteDirection(directionId), 'Drejtimi ka grupe dhe nuk mund të fshihet.');
    await this.#record(actor, AuditAction.DIRECTION_DELETED, 'Direction', directionId, { studyYearId, name });
  }

  // ---------- groups ----------

  async listGroups() {
    return (await this.#structure.listGroups()).map(groupView);
  }

  /**
   * Pre: the location and the year exist, the direction (if any) is one of that year, and no other
   * group of the year at this location has the name. `groupId` null = new group.
   */
  async saveGroup(actor, groupId, { name, locationId, studyYearId, directionId }) {
    const fields = { name: requiredName(name, 'Emri i grupit'), locationId, studyYearId, directionId: directionId || null };
    if (groupId) await this.#group(groupId);
    const location = await this.#campus.findLocation(locationId);
    if (!location) throw new NotFoundError('Lokacioni nuk u gjet.');
    await this.#year(studyYearId);
    if (fields.directionId && (await this.#direction(fields.directionId)).studyYearId !== studyYearId) {
      throw new InvalidInputError('Drejtimi nuk është në vitin e zgjedhur.');
    }
    const same = await this.#structure.findGroupByName(locationId, studyYearId, fields.name);
    if (same && same.id !== groupId) {
      throw new InvalidStateError(`Grupi ${fields.name} ekziston tashmë në këtë vit në ${location.name}.`);
    }

    const group = groupId ? await this.#structure.updateGroup(groupId, fields) : await this.#structure.createGroup(fields);
    await this.#record(actor, AuditAction.GROUP_SAVED, 'StudyGroup', group.id, fields);
    return groupView(group);
  }

  async deleteGroup(actor, groupId) {
    const { name } = await this.#group(groupId);
    await refuseIfUsed(
      () => this.#structure.deleteGroup(groupId),
      'Grupi ka studentë, lëndë, orar ose prezencë dhe nuk mund të fshihet.',
    );
    await this.#record(actor, AuditAction.GROUP_DELETED, 'StudyGroup', groupId, { name });
  }

  // ---------- helpers ----------

  async #department(id) {
    return found(await this.#structure.findDepartment(id), 'Departamenti nuk u gjet.');
  }

  async #year(id) {
    return found(await this.#structure.findYear(id), 'Viti nuk u gjet.');
  }

  async #direction(id) {
    return found(await this.#structure.findDirection(id), 'Drejtimi nuk u gjet.');
  }

  async #group(id) {
    return found(await this.#structure.findGroup(id), 'Grupi nuk u gjet.');
  }

  #record(actor, action, entityType, entityId, details) {
    return this.#audit.record({ action, actorId: actor.id, entityType, entityId, details, ip: actor.ip });
  }
}

/** @throws NotFoundError */
function found(row, message) {
  if (!row) throw new NotFoundError(message);
  return row;
}

/** @throws InvalidInputError */
function requiredName(value, label) {
  const name = value?.trim();
  if (!name) throw new InvalidInputError(`${label} është i detyrueshëm.`);
  return name;
}

/** Runs a delete; if other rows still point to it, the database refuses and the admin sees `message`. */
async function refuseIfUsed(remove, message) {
  try {
    await remove();
  } catch (err) {
    if (err.code === 'P2003') throw new InvalidStateError(message);
    throw err;
  }
}

function groupView({ _count, ...group }) {
  return { ...group, studentCount: _count.students };
}
