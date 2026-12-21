import {
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';

/** Rooms (with the position the geofence check uses) and semesters (with holidays). */
export class CampusAdminService {
  #campus;
  #audit;

  /**
   * @param {object} deps
   * @param {import('../../data/admin/AdminCampusRepository.js').AdminCampusRepository} deps.campus
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   */
  constructor({ campus, audit }) {
    this.#campus = campus;
    this.#audit = audit;
  }

  // ---------- rooms ----------

  listRooms() {
    return this.#campus.listRooms();
  }

  /** Pre: unique name; latitude and longitude both given or both empty. `roomId` null = new room. */
  async saveRoom(actor, roomId, data) {
    const fields = this.#roomFields(data);
    const sameName = await this.#campus.findRoomByName(fields.name);
    if (sameName && sameName.id !== roomId) throw new InvalidStateError(`Salla ${fields.name} ekziston tashmë.`);
    if (roomId && !(await this.#campus.findRoom(roomId))) throw new NotFoundError('Salla nuk u gjet.');

    const room = roomId ? await this.#campus.updateRoom(roomId, fields) : await this.#campus.createRoom(fields);
    await this.#record(actor, AuditAction.ROOM_SAVED, 'Room', room.id, fields);
    return room;
  }

  async deleteRoom(actor, roomId) {
    if (!(await this.#campus.findRoom(roomId))) throw new NotFoundError('Salla nuk u gjet.');
    try {
      await this.#campus.deleteRoom(roomId);
    } catch (err) {
      if (err.code === 'P2003') throw new InvalidStateError('Salla përdoret në orar ose seanca dhe nuk mund të fshihet.');
      throw err;
    }
    await this.#record(actor, AuditAction.ROOM_DELETED, 'Room', roomId);
  }

  // ---------- semesters ----------

  async listSemesters() {
    const semesters = await this.#campus.listSemesters();
    return semesters.map(({ _count, ...semester }) => ({ ...semester, courseCount: _count.courses }));
  }

  /** Pre: unique name, start before end, holidays inside the semester. */
  async saveSemester(actor, semesterId, data) {
    const fields = this.#semesterFields(data);
    const sameName = await this.#campus.findSemesterByName(fields.name);
    if (sameName && sameName.id !== semesterId) throw new InvalidStateError(`Semestri ${fields.name} ekziston tashmë.`);
    if (semesterId && !(await this.#campus.findSemester(semesterId))) throw new NotFoundError('Semestri nuk u gjet.');

    const semester = semesterId
      ? await this.#campus.updateSemester(semesterId, fields)
      : await this.#campus.createSemester(fields);
    await this.#record(actor, AuditAction.SEMESTER_SAVED, 'Semester', semester.id, { name: fields.name });
    return semester;
  }

  async deleteSemester(actor, semesterId) {
    if (!(await this.#campus.findSemester(semesterId))) throw new NotFoundError('Semestri nuk u gjet.');
    if ((await this.#campus.countCoursesInSemester(semesterId)) > 0) {
      throw new InvalidStateError('Semestri ka lëndë. Zhvendosni lëndët para se ta fshini.');
    }
    try {
      await this.#campus.deleteSemester(semesterId);
    } catch (err) {
      if (err.code === 'P2003') throw new InvalidStateError('Semestri ka orar dhe nuk mund të fshihet.');
      throw err;
    }
    await this.#record(actor, AuditAction.SEMESTER_DELETED, 'Semester', semesterId);
  }

  #roomFields({ name, building, latitude, longitude, radiusMeters, capacity }) {
    if (!name?.trim()) throw new InvalidInputError('Emri i sallës është i detyrueshëm.');
    const hasLat = latitude !== null && latitude !== undefined;
    const hasLng = longitude !== null && longitude !== undefined;
    if (hasLat !== hasLng) throw new InvalidInputError('Jepni edhe gjerësinë edhe gjatësinë gjeografike, ose asnjërën.');
    if (hasLat && (Math.abs(latitude) > 90 || Math.abs(longitude) > 180)) {
      throw new InvalidInputError('Koordinatat nuk janë të vlefshme.');
    }
    const radius = radiusMeters ?? 50;
    if (!Number.isInteger(radius) || radius < 10 || radius > 1000) throw new InvalidInputError('Rrezja duhet të jetë 10–1000 m.');
    return {
      name: name.trim(),
      building: building?.trim() || null,
      latitude: hasLat ? latitude : null,
      longitude: hasLng ? longitude : null,
      radiusMeters: radius,
      capacity: capacity ?? null,
    };
  }

  #semesterFields({ name, startDate, endDate, holidays = [] }) {
    if (!name?.trim()) throw new InvalidInputError('Emri i semestrit është i detyrueshëm.');
    const day = (value, label) => {
      const date = new Date(`${value}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '') || Number.isNaN(date.getTime())) {
        throw new InvalidInputError(`${label} nuk është e vlefshme.`);
      }
      return date;
    };
    const start = day(startDate, 'Data e fillimit');
    const end = day(endDate, 'Data e mbarimit');
    if (end <= start) throw new InvalidInputError('Semestri duhet të mbarojë pas fillimit.');
    const days = [...new Set(holidays)].map((h) => day(h, 'Data e pushimit')).sort((a, b) => a - b);
    if (days.some((d) => d < start || d > end)) throw new InvalidInputError('Pushimet duhet të jenë brenda semestrit.');
    return { name: name.trim(), startDate: start, endDate: end, holidays: days };
  }

  #record(actor, action, entityType, entityId, details = null) {
    return this.#audit.record({ action, actorId: actor.id, entityType, entityId, details, ip: actor.ip });
  }
}
