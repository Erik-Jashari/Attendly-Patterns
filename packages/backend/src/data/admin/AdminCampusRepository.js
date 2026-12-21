import { Database } from '../../common/database/prisma.client.js';

/** Rooms and semesters. */
export class AdminCampusRepository {
  // ---------- rooms ----------

  listRooms() {
    return Database.getClient().room.findMany({ orderBy: { name: 'asc' } });
  }

  findRoom(id) {
    return Database.getClient().room.findUnique({ where: { id } });
  }

  findRoomByName(name) {
    return Database.getClient().room.findUnique({ where: { name } });
  }

  createRoom(data) {
    return Database.getClient().room.create({ data });
  }

  updateRoom(id, data) {
    return Database.getClient().room.update({ where: { id }, data });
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
