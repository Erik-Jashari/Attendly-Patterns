import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CampusAdminService } from '../src/business/admin/CampusAdminService.js';
import { CourseAdminService } from '../src/business/admin/CourseAdminService.js';
import { StudentCsvImporter } from '../src/business/admin/StudentCsvImporter.js';
import { UserAdminService } from '../src/business/admin/UserAdminService.js';
import { ForbiddenError, InvalidInputError, InvalidStateError, NotFoundError } from '../src/common/errors/domain-errors.js';
import { AdminCourseSchemas } from '../src/presentation/admin/AdminCoursesController.js';

const audit = () => ({ entries: [], record: async function (e) { this.entries.push(e); } });
const admin = { id: 'admin-1', ip: '10.0.0.1' };

// ---------- CSV ----------

describe('StudentCsvImporter', () => {
  const importer = new StudentCsvImporter();

  test('reads Albanian headers and ";" separators', () => {
    const { students, errors } = importer.read('Emri;Mbiemri;Email;Numri i studentit;Viti\nArta;Krasniqi;ARTA@ubt-uni.net;210712345;2\n');
    assert.deepEqual(errors, []);
    assert.equal(students[0].data.email, 'arta@ubt-uni.net');
    assert.equal(students[0].data.yearOfStudy, 2);
  });

  test('reports every problem with its line number', () => {
    const csv = [
      'firstName,lastName,email,studentNumber',
      'Arta,Krasniqi,arta@ubt-uni.net,1',
      ',Berisha,not-an-email,2',
      'Dua,Lipa,arta@ubt-uni.net,1',
    ].join('\n');
    const { students, errors } = importer.read(csv);
    assert.equal(students.length, 1);
    assert.deepEqual(errors.map((e) => e.line), [3, 4]);
    assert.match(errors[1].message, /përsëritet \(rreshti 2\)/);
  });

  test('a missing required column stops the import', () => {
    assert.throws(() => importer.read('emri,mbiemri\nA,B'), InvalidInputError);
  });
});

// ---------- users ----------

function userAdmin({ existing = [] } = {}) {
  const created = [];
  const revoked = [];
  const users = new Map([
    ['s1', { id: 's1', role: 'STUDENT', email: 's1@x.net', isActive: true, firstName: 'S', lastName: 'One', studentNumber: '9' }],
    ['p1', { id: 'p1', role: 'PROFESSOR', email: 'p1@x.net', isActive: true, firstName: 'P', lastName: 'One' }],
  ]);
  const repo = {
    findExisting: async ({ emails, studentNumbers }) =>
      [...existing, ...users.values()].filter((u) => emails.includes(u.email) || studentNumbers.includes(u.studentNumber)),
    create: async (data) => ({ id: 'new', ...data }),
    createMany: async (rows) => {
      created.push(...rows);
      return rows;
    },
    findById: async (id) => users.get(id) ?? null,
    update: async (id, data) => Object.assign(users.get(id), data),
  };
  const auth = {
    hashPassword: async (password) => `hash:${password}`,
    revokeAllSessions: async (id) => revoked.push(id),
    setTemporaryPassword: async () => {},
  };
  const devices = new Set(['s1']);
  const attendance = { resetDevice: async (id) => devices.delete(id) };
  const log = audit();
  return { service: new UserAdminService({ users: repo, auth, audit: log, attendance }), created, revoked, log, devices };
}

describe('UserAdminService', () => {
  const csv = 'emri,mbiemri,email,numri i studentit\nArta,K,arta@ubt-uni.net,1\nBesa,B,besa@ubt-uni.net,2\n';

  test('import is all or nothing: one taken email → nobody is created', async () => {
    const { service, created } = userAdmin({ existing: [{ id: 'x', email: 'besa@ubt-uni.net', studentNumber: null }] });
    const result = await service.importStudents(admin, csv);
    assert.equal(result.created, 0);
    assert.deepEqual(result.errors.map((e) => e.line), [3]);
    assert.equal(created.length, 0);
  });

  test('import with temporary passwords: they must be changed at the first login', async () => {
    const { service, created, log } = userAdmin();
    const result = await service.importStudents(admin, csv, { withPasswords: true });
    assert.equal(result.created, 2);
    assert.equal(result.credentials.length, 2);
    assert.ok(created.every((u) => u.mustChangePassword && u.passwordHash.startsWith('hash:') && u.role === 'STUDENT'));
    assert.equal(log.entries[0].action, 'admin.user.import');
  });

  test('import without passwords: students log in with Microsoft/Google only', async () => {
    const { service, created } = userAdmin();
    await service.importStudents(admin, csv);
    assert.ok(created.every((u) => u.passwordHash === null && !u.mustChangePassword));
  });

  test('create: unique email, role-specific fields, temporary password returned once', async () => {
    const { service } = userAdmin();
    await assert.rejects(
      service.create(admin, { role: 'STUDENT', firstName: 'A', lastName: 'B', email: 'S1@x.net', studentNumber: '5' }),
      InvalidStateError,
    );
    const { user, temporaryPassword } = await service.create(admin, {
      role: 'PROFESSOR', firstName: 'Ana', lastName: 'Prof', email: 'ana@x.net', studentNumber: '77', title: 'Dr.',
    });
    assert.equal(user.studentNumber, null); // not a student field for a professor
    assert.equal(temporaryPassword.length, 12);
  });

  test('deactivate logs the user out everywhere; an admin cannot deactivate themselves', async () => {
    const { service, revoked } = userAdmin();
    await service.setActive(admin, 's1', false);
    assert.deepEqual(revoked, ['s1']);
    await assert.rejects(service.setActive({ id: 's1' }, 's1', false), ForbiddenError);
  });

  test('reset device: only for a student with a device, through attendance, audited', async () => {
    const { service, devices, log } = userAdmin();
    await service.resetDevice(admin, 's1');
    assert.equal(devices.has('s1'), false);
    assert.equal(log.entries[0].action, 'admin.user.reset_device');
    await assert.rejects(service.resetDevice(admin, 's1'), InvalidStateError);
    await assert.rejects(service.resetDevice(admin, 'p1'), InvalidInputError);
  });
});

// ---------- courses ----------

describe('CourseAdminService', () => {
  const students = [
    { id: 'a', email: 'a@x.net', studentNumber: '1', isActive: true },
    { id: 'b', email: 'b@x.net', studentNumber: '2', isActive: false },
  ];
  function courseAdmin() {
    const enrolled = [];
    const repo = {
      findById: async () => ({ id: 'c1', code: 'C1', name: 'C', credits: 6, maxAbsences: 3, semester: null }),
      findStudents: async ({ emails, studentNumbers }) =>
        students.filter((s) => emails.includes(s.email) || studentNumbers.includes(s.studentNumber)),
      enroll: async (courseId, ids) => enrolled.push(...ids),
    };
    return { service: new CourseAdminService({ courses: repo, campus: {}, audit: audit() }), enrolled };
  }

  test('enroll by email or student number', async () => {
    const { service, enrolled } = courseAdmin();
    const result = await service.enroll(admin, 'c1', ['A@x.net', '1']);
    assert.equal(result.enrolled, 1); // the same student twice
    assert.deepEqual(enrolled, ['a']);
  });

  test('unknown or deactivated students: nobody is enrolled', async () => {
    const { service, enrolled } = courseAdmin();
    const result = await service.enroll(admin, 'c1', ['a@x.net', 'nobody@x.net', '2']);
    assert.equal(result.enrolled, 0);
    assert.deepEqual(result.errors.map((e) => e.line), [2, 3]);
    assert.deepEqual(enrolled, []);
  });
});

// ---------- rooms and semesters ----------

describe('AdminCourseSchemas', () => {
  test('any semester id is accepted, also the seeded "dev-semester" (not a UUID)', () => {
    assert.equal(AdminCourseSchemas.update.safeParse({ semesterId: 'dev-semester' }).success, true);
    assert.equal(AdminCourseSchemas.update.safeParse({ semesterId: null }).success, true);
  });
});

describe('CampusAdminService', () => {
  /** Two locations; D101 exists in Ferizaj. */
  function campusAdmin() {
    const locations = [{ id: 'l1', name: 'UBT Dukagjini' }, { id: 'l2', name: 'UBT Ferizaj' }];
    const rooms = [{ id: 'r1', name: 'D101', locationId: 'l2' }];
    const log = audit();
    const inUse = async () => {
      throw Object.assign(new Error('foreign key'), { code: 'P2003' });
    };
    const campus = {
      listLocations: async () => locations.map((l) => ({ ...l, _count: { rooms: rooms.filter((r) => r.locationId === l.id).length } })),
      findLocation: async (id) => locations.find((l) => l.id === id) ?? null,
      findLocationByName: async (name) => locations.find((l) => l.name === name) ?? null,
      createLocation: async (data) => ({ id: 'new', ...data }),
      updateLocation: async (id, data) => ({ id, ...data }),
      deleteLocation: async (id) => (rooms.some((r) => r.locationId === id) ? inUse() : undefined),
      findRoom: async (id) => rooms.find((r) => r.id === id) ?? null,
      findRoomByName: async (locationId, name) => rooms.find((r) => r.locationId === locationId && r.name === name) ?? null,
      createRoom: async (data) => ({ id: 'new', ...data }),
      updateRoom: async (id, data) => ({ id, ...data }),
      findSemesterByName: async () => null,
      createSemester: async (data) => ({ id: 's1', ...data }),
    };
    return { service: new CampusAdminService({ campus, audit: log }), log };
  }
  const { service } = campusAdmin();

  test('a location needs both coordinates or none, and a radius of 10 to 1000 m', async () => {
    await assert.rejects(service.saveLocation(admin, null, { name: 'UBT Peja', latitude: 42.6 }), InvalidInputError);
    await assert.rejects(service.saveLocation(admin, null, { name: 'UBT Peja', radiusMeters: 5 }), InvalidInputError);
    const location = await service.saveLocation(admin, null, { name: ' UBT Peja ', groupPrefix: ' GP ' });
    assert.deepEqual(location, { id: 'new', name: 'UBT Peja', groupPrefix: 'GP', latitude: null, longitude: null, radiusMeters: 60 });
  });

  test('a location name is unique, but a location can be saved under its own name', async () => {
    await assert.rejects(service.saveLocation(admin, null, { name: 'UBT Ferizaj' }), InvalidStateError);
    await assert.rejects(service.saveLocation(admin, 'none', { name: 'X' }), NotFoundError);
    assert.equal((await service.saveLocation(admin, 'l2', { name: 'UBT Ferizaj' })).id, 'l2');
  });

  test('a location with rooms cannot be deleted; an empty one can, audited', async () => {
    const s = campusAdmin();
    assert.deepEqual((await s.service.listLocations()).map((l) => l.roomCount), [0, 1]);
    await assert.rejects(s.service.deleteLocation(admin, 'l2'), InvalidStateError);
    await s.service.deleteLocation(admin, 'l1');
    assert.deepEqual(s.log.entries.map((e) => [e.action, e.entityId]), [['admin.location.delete', 'l1']]);
  });

  test('the same room name may exist in two locations, but only once in each', async () => {
    await assert.rejects(service.saveRoom(admin, null, { name: 'D101', locationId: 'l2' }), InvalidStateError);
    const room = await service.saveRoom(admin, null, { name: ' D101 ', locationId: 'l1' });
    assert.deepEqual(room, { id: 'new', name: 'D101', locationId: 'l1', capacity: null });
    assert.equal((await service.saveRoom(admin, 'r1', { name: 'D101', locationId: 'l2', capacity: 30 })).capacity, 30);
  });

  test('a room needs an existing location', async () => {
    await assert.rejects(service.saveRoom(admin, null, { name: 'D101' }), InvalidInputError);
    await assert.rejects(service.saveRoom(admin, null, { name: 'D101', locationId: 'none' }), NotFoundError);
  });

  test('a semester ends after it starts and its holidays are inside it', async () => {
    const base = { name: 'S', startDate: '2026-10-01', endDate: '2027-01-31' };
    await assert.rejects(service.saveSemester(admin, null, { ...base, endDate: '2026-09-01' }), InvalidInputError);
    await assert.rejects(service.saveSemester(admin, null, { ...base, holidays: ['2027-03-01'] }), InvalidInputError);
    const semester = await service.saveSemester(admin, null, { ...base, holidays: ['2026-12-25', '2026-12-25'] });
    assert.equal(semester.holidays.length, 1);
  });
});
