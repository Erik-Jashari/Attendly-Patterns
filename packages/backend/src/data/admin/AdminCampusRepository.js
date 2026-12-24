import { Database } from '../../common/database/prisma.client.js';

const ROOM_INCLUDE = Object.freeze({ location: { select: { id: true, name: true } } });

/** Locations, their rooms, and semesters. */
export class AdminCampusRepository {
  // ---------- locations ----------

  listLocations() {
    return Database.getClient().location.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { rooms: true } } },
    });
  }

  findLocation(id) {
    return Database.getClient().location.findUnique({ where: { id } });
  }

  findLocationByName(name) {
    return Database.getClient().location.findUnique({ where: { name } });
  }

  createLocation(data) {
    return Database.getClient().location.create({ data });
  }

  updateLocation(id, data) {
    return Database.getClient().location.update({ where: { id }, data });
  }

  deleteLocation(id) {
    return Database.getClient().location.delete({ where: { id } });
  }

  // ---------- rooms ----------

  /** With each room's location, by location and then by name. */
  listRooms() {
    return Database.getClient().room.findMany({
      orderBy: [{ location: { name: 'asc' } }, { name: 'asc' }],
      include: ROOM_INCLUDE,
    });
  }

  findRoom(id) {
    return Database.getClient().room.findUnique({ where: { id } });
  }

  /** Room names are unique only inside a location. */
  findRoomByName(locationId, name) {
    return Database.getClient().room.findUnique({ where: { locationId_name: { locationId, name } } });
  }

  createRoom(data) {
    return Database.getClient().room.create({ data, include: ROOM_INCLUDE });
  }

  updateRoom(id, data) {
    return Database.getClient().room.update({ where: { id }, data, include: ROOM_INCLUDE });
  }

  deleteRoom(id) {
    return Database.getClient().room.delete({ where: { id } });
  }

  // ---------- semesters ----------

  listSemesters() {
    return Database.getClient().semester.findMany({
      orderBy: { startDate: 'desc' },
      include: { _count: { select: { courses: true } } },
    });
  }

  findSemester(id) {
    return Database.getClient().semester.findUnique({ where: { id } });
  }

  findSemesterByName(name) {
    return Database.getClient().semester.findUnique({ where: { name } });
  }

  createSemester(data) {
    return Database.getClient().semester.create({ data });
  }

  updateSemester(id, data) {
    return Database.getClient().semester.update({ where: { id }, data });
  }

  countCoursesInSemester(semesterId) {
    return Database.getClient().course.count({ where: { semesterId } });
  }

  deleteSemester(id) {
    return Database.getClient().semester.delete({ where: { id } });
  }
}
