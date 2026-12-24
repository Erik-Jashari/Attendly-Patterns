import {
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';

const DEFAULT_RADIUS_METERS = 60;
const DEFAULT_TEACHING_WEEKS = 12;
const MAX_TEACHING_WEEKS = 53;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Locations (with the position the geofence check uses), their rooms, and semesters (with holidays). */
export class CampusAdminService {
  #campus;
  #sessions;
  #audit;

  /**
   * @param {object} deps
   * @param {import('../../data/admin/AdminCampusRepository.js').AdminCampusRepository} deps.campus
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions its sessions follow the semester's dates
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   */
  constructor({ campus, sessions, audit }) {
    this.#campus = campus;
    this.#sessions = sessions;
    this.#audit = audit;
  }

  // ---------- locations ----------

  async listLocations() {
    const locations = await this.#campus.listLocations();
    return locations.map(({ _count, ...location }) => ({ ...location, roomCount: _count.rooms }));
  }

  /** Pre: unique name; latitude and longitude both given or both empty. `locationId` null = new location. */
  async saveLocation(actor, locationId, data) {
    const fields = this.#locationFields(data);
    const sameName = await this.#campus.findLocationByName(fields.name);
    if (sameName && sameName.id !== locationId) throw new InvalidStateError(`Lokacioni ${fields.name} ekziston tashmë.`);
    if (locationId && !(await this.#campus.findLocation(locationId))) throw new NotFoundError('Lokacioni nuk u gjet.');

    const location = locationId
      ? await this.#campus.updateLocation(locationId, fields)
      : await this.#campus.createLocation(fields);
    await this.#record(actor, AuditAction.LOCATION_SAVED, 'Location', location.id, fields);
    return location;
  }

  async deleteLocation(actor, locationId) {
    if (!(await this.#campus.findLocation(locationId))) throw new NotFoundError('Lokacioni nuk u gjet.');
    try {
      await this.#campus.deleteLocation(locationId);
    } catch (err) {
      if (err.code === 'P2003') throw new InvalidStateError('Lokacioni ka salla ose grupe dhe nuk mund të fshihet.');
      throw err;
    }
    await this.#record(actor, AuditAction.LOCATION_DELETED, 'Location', locationId);
  }

  // ---------- rooms ----------

  listRooms() {
    return this.#campus.listRooms();
  }

  /** Pre: the location exists and has no other room with this name. `roomId` null = new room. */
  async saveRoom(actor, roomId, data) {
    const fields = this.#roomFields(data);
    const location = await this.#campus.findLocation(fields.locationId);
    if (!location) throw new NotFoundError('Lokacioni nuk u gjet.');
    const sameName = await this.#campus.findRoomByName(location.id, fields.name);
    if (sameName && sameName.id !== roomId) {
      throw new InvalidStateError(`Salla ${fields.name} ekziston tashmë në ${location.name}.`);
    }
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

  /**
   * Pre: unique name, start before end, teaching weeks and holidays inside the semester.
   * Post: if the dates of an existing semester changed, its future sessions follow them.
   */
  async saveSemester(actor, semesterId, data) {
    const existing = semesterId ? await this.#campus.findSemester(semesterId) : null;
    if (semesterId && !existing) throw new NotFoundError('Semestri nuk u gjet.');
    const fields = this.#semesterFields({ ...data, teachingWeeks: data.teachingWeeks ?? existing?.teachingWeeks });
    const sameName = await this.#campus.findSemesterByName(fields.name);
    if (sameName && sameName.id !== semesterId) throw new InvalidStateError(`Semestri ${fields.name} ekziston tashmë.`);
    const datesChanged = Boolean(existing) && calendarOf(existing) !== calendarOf(fields);
    if (datesChanged) await this.#sessions.checkSemesterCalendar({ id: semesterId, ...fields });

    const semester = semesterId
      ? await this.#campus.updateSemester(semesterId, fields)
      : await this.#campus.createSemester(fields);
    await this.#record(actor, AuditAction.SEMESTER_SAVED, 'Semester', semester.id, { name: fields.name });
    const sessions = datesChanged ? await this.#sessions.updateSemesterSessions(actor, semesterId) : { created: 0, removed: 0 };
    return { ...semester, sessions };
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

  #roomFields({ name, locationId, capacity }) {
    if (!name?.trim()) throw new InvalidInputError('Emri i sallës është i detyrueshëm.');
    if (!locationId) throw new InvalidInputError('Zgjidhni lokacionin e sallës.');
    return { name: name.trim(), locationId, capacity: capacity ?? null };
  }

  #locationFields({ name, groupPrefix, latitude, longitude, radiusMeters }) {
    if (!name?.trim()) throw new InvalidInputError('Emri i lokacionit është i detyrueshëm.');
    const hasLat = latitude !== null && latitude !== undefined;
    const hasLng = longitude !== null && longitude !== undefined;
    if (hasLat !== hasLng) throw new InvalidInputError('Jepni edhe gjerësinë edhe gjatësinë gjeografike, ose asnjërën.');
    if (hasLat && (Math.abs(latitude) > 90 || Math.abs(longitude) > 180)) {
      throw new InvalidInputError('Koordinatat nuk janë të vlefshme.');
    }
    const radius = radiusMeters ?? DEFAULT_RADIUS_METERS;
    if (!Number.isInteger(radius) || radius < 10 || radius > 1000) throw new InvalidInputError('Rrezja duhet të jetë 10–1000 m.');
    return {
      name: name.trim(),
      groupPrefix: groupPrefix?.trim() ?? '',
      latitude: hasLat ? latitude : null,
      longitude: hasLng ? longitude : null,
      radiusMeters: radius,
    };
  }

  #semesterFields({ name, startDate, endDate, teachingWeeks = DEFAULT_TEACHING_WEEKS, holidays = [] }) {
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
    if (!Number.isInteger(teachingWeeks) || teachingWeeks < 1 || teachingWeeks > MAX_TEACHING_WEEKS) {
      throw new InvalidInputError(`Javët e mësimit duhet të jenë 1–${MAX_TEACHING_WEEKS}.`);
    }
    if (start.getTime() + (teachingWeeks - 1) * WEEK_MS > end.getTime()) {
      throw new InvalidInputError(`Semestri mbaron para se të kalojnë ${teachingWeeks} javë mësimi.`);
    }
    const days = [...new Set(holidays)].map((h) => day(h, 'Data e pushimit')).sort((a, b) => a - b);
    if (days.some((d) => d < start || d > end)) throw new InvalidInputError('Pushimet duhet të jenë brenda semestrit.');
    return { name: name.trim(), startDate: start, endDate: end, teachingWeeks, holidays: days };
  }

  #record(actor, action, entityType, entityId, details = null) {
    return this.#audit.record({ action, actorId: actor.id, entityType, entityId, details, ip: actor.ip });
  }
}

/** The dates that decide which sessions a semester has, to see whether they changed. */
function calendarOf({ startDate, endDate, teachingWeeks, holidays }) {
  return [startDate, endDate, ...[...holidays].sort((a, b) => a - b)].map((day) => day.toISOString()).join() + teachingWeeks;
}
