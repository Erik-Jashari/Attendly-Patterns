import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CampusAdminService } from '../src/business/admin/CampusAdminService.js';
import { CourseAdminService } from '../src/business/admin/CourseAdminService.js';
import { GroupEnrollmentService } from '../src/business/admin/GroupEnrollmentService.js';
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

const GROUPS = [
  { id: 'g1a', name: 'G1a', location: { name: 'UBT Dukagjini' }, studyYear: { number: 3 } },
  { id: 'g1a-pe', name: 'G1a', location: { name: 'UBT Peja' }, studyYear: { number: 3 } },
  { id: 'gfe', name: 'GFE', location: { name: 'UBT Ferizaj' }, studyYear: { number: 3 } },
];

function userAdmin({ existing = [] } = {}) {
  const moved = [];
  const created = [];
  const revoked = [];
  const users = new Map([
    ['s0', { id: 's0', role: 'STUDENT', studentNumber: '8', paymentOverdue: true }],
    ['s1', { id: 's1', role: 'STUDENT', email: 's1@x.net', isActive: true, firstName: 'S', lastName: 'One', studentNumber: '9' }],
    ['p1', { id: 'p1', role: 'PROFESSOR', email: 'p1@x.net', isActive: true, firstName: 'P', lastName: 'One' }],
  ]);
  const repo = {
    findExisting: async ({ emails, studentNumbers }) =>
      [...existing, ...users.values()].filter((u) => emails.includes(u.email) || studentNumbers.includes(u.studentNumber)),
    create: async (data) => ({ id: 'new', ...data }),
    createMany: async (rows) => {
      created.push(...rows);
      return rows.map((row) => ({ id: row.email, ...row }));
    },
    findById: async (id) => users.get(id) ?? null,
    update: async (id, data) => Object.assign(users.get(id), data),
    findStudentsByNumber: async (numbers) => [...users.values()].filter((u) => u.role === 'STUDENT' && numbers.includes(u.studentNumber)),
    setPaymentOverdue: async (ids, paymentOverdue) => {
      for (const id of ids) Object.assign(users.get(id), { paymentOverdue });
      return ids.length;
    },
  };
  const auth = {
    hashPassword: async (password) => `hash:${password}`,
    revokeAllSessions: async (id) => revoked.push(id),
    setTemporaryPassword: async () => {},
  };
  const devices = new Set(['s1']);
  const attendance = { resetDevice: async (id) => devices.delete(id) };
  const log = audit();
  const structure = {
    findGroup: async (id) => GROUPS.find((g) => g.id === id) ?? null,
    findDepartment: async (id) => (id === 'd1' ? { id } : null),
    findGroupsByNames: async (names) => GROUPS.filter((g) => names.some((n) => n.toLowerCase() === g.name.toLowerCase())),
  };
  const groupEnrollments = { updateStudents: async (ids) => moved.push(...ids) };
  const service = new UserAdminService({ users: repo, auth, audit: log, attendance, structure, groupEnrollments });
  return { service, created, revoked, log, devices, moved, users };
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

  test('home group: must exist, replaces the typed program and year, and updates the enrollments', async () => {
    const { service, moved } = userAdmin();
    await assert.rejects(service.update(admin, 's1', { homeGroupId: 'none' }), InvalidInputError);
    assert.equal((await service.update(admin, 's1', { program: 'SHKI', yearOfStudy: 2 })).program, 'SHKI');
    const student = await service.update(admin, 's1', { homeGroupId: 'g1a' });
    assert.deepEqual([student.homeGroupId, student.program, student.yearOfStudy], ['g1a', null, null]);
    assert.equal((await service.update(admin, 's1', { homeGroupId: null })).homeGroupId, null);
    assert.deepEqual(moved, ['s1', 's1', 's1']);
  });

  test('a professor gets a department from the list and never a home group', async () => {
    const { service, moved } = userAdmin();
    await assert.rejects(service.update(admin, 'p1', { departmentId: 'none' }), InvalidInputError);
    const professor = await service.update(admin, 'p1', { departmentId: 'd1', department: 'text', homeGroupId: 'g1a' });
    assert.deepEqual([professor.departmentId, professor.department, professor.homeGroupId], ['d1', null, null]);
    assert.deepEqual(moved, []);
  });

  test('staff type: only for a professor, who is a professor unless the admin picks assistant', async () => {
    const { service } = userAdmin();
    assert.equal((await service.update(admin, 'p1', {})).staffType, 'PROFESSOR');
    assert.equal((await service.update(admin, 'p1', { staffType: 'ASSISTANT' })).staffType, 'ASSISTANT');
    assert.equal((await service.update(admin, 'p1', { title: 'Dr.' })).staffType, 'ASSISTANT', 'other changes keep it');
    assert.equal((await service.update(admin, 's1', { staffType: 'ASSISTANT' })).staffType, 'PROFESSOR');
    assert.equal((await service.update(admin, 'p1', { paymentOverdue: true })).paymentOverdue, false);
  });

  test('payment marks by CSV: the preview only counts, an unknown number stops everything', async () => {
    const { service, users, log } = userAdmin();
    const csv = 'Numri i studentit\n9\n8\n';
    assert.deepEqual(await service.importPaymentMarks(admin, csv, { overdue: true, preview: true }), { changed: 1, unchanged: 1, errors: [] });
    assert.deepEqual([users.get('s1').paymentOverdue, log.entries.length], [undefined, 0]);

    const bad = await service.importPaymentMarks(admin, `${csv}77\n`, { overdue: true, preview: false });
    assert.deepEqual([bad.changed, bad.errors.map((e) => e.line), users.get('s1').paymentOverdue], [0, [4], undefined]);

    assert.equal((await service.importPaymentMarks(admin, csv, { overdue: true, preview: false })).changed, 1);
    assert.equal(users.get('s1').paymentOverdue, true);
    assert.deepEqual(log.entries[0].details, { count: 1, overdue: true });
    assert.equal((await service.importPaymentMarks(admin, csv, { overdue: false, preview: false })).changed, 2);
    await assert.rejects(service.importPaymentMarks(admin, 'emri\nA\n', { overdue: true, preview: true }), InvalidInputError);
  });

  test('import with groups: by name in any case; the location or year is needed when the name repeats', async () => {
    const { service, created, moved } = userAdmin();
    const header = 'emri,mbiemri,email,numri i studentit,grupi,lokacioni,viti\n';
    const bad = await service.importStudents(admin, `${header}A,A,a@x.net,1,G1a,,\nB,B,b@x.net,2,G99,,\nC,C,c@x.net,3,GFE,UBT Peja,\n`);
    assert.deepEqual([bad.created, bad.errors.map((e) => e.line)], [0, [2, 3, 4]]);
    assert.match(bad.errors[0].message, /disa grupe G1a.*lokacioni/);
    assert.match(bad.errors[2].message, /GFE \(UBT Peja\) nuk ekziston/);
    const good = await service.importStudents(admin, `${header}A,A,a@x.net,1,g1a,ubt peja,\nB,B,b@x.net,2,GFE,,3\nC,C,c@x.net,3,,,2\n`);
    assert.equal(good.created, 3);
    assert.deepEqual(created.map((s) => [s.homeGroupId, s.yearOfStudy]), [['g1a-pe', null], ['gfe', null], [null, 2]]);
    assert.deepEqual(moved, ['a@x.net', 'b@x.net']);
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
    const updated = [];
    const saved = [];
    const repo = {
      findByCode: async (code) => (code === 'OLDU' ? { id: 'old' } : null),
      createAll: async (rows, professorIds, groupIds) => {
        saved.push(...rows.map((row) => ({ ...row, groupIds })));
        return rows.map((row) => ({ id: row.code, ...row }));
      },
      update: async (id, data) => ({ id, ...data }),
      findById: async () => ({ id: 'c1', code: 'C1', name: 'C', credits: 6, maxAbsences: 3, semester: null, groups: [{ id: 'g1' }] }),
      findStudents: async ({ emails, studentNumbers }) =>
        students.filter((s) => emails.includes(s.email) || studentNumbers.includes(s.studentNumber)),
      enroll: async (courseId, ids) => enrolled.push(...ids),
    };
    const service = new CourseAdminService({
      courses: repo,
      campus: {},
      structure: { countGroups: async (ids) => ids.filter((id) => ['g1', 'g2'].includes(id)).length },
      groupEnrollments: { updateCourse: async (id) => updated.push(id) },
      audit: audit(),
    });
    return { service, enrolled, updated, saved };
  }
  const java = { code: 'java', name: 'Entry to Java', credits: 6, maxAbsences: 3 };

  test('the checkbox also creates the exercise course, with the same groups and no credits', async () => {
    const { service, saved, updated } = courseAdmin();
    await service.create(admin, { ...java, groupIds: ['g1', 'g2'], withExercises: true });
    assert.deepEqual(saved.map((c) => [c.code, c.name, c.credits, c.groupIds]), [
      ['JAVA', 'Entry to Java', 6, ['g1', 'g2']],
      ['JAVAU', 'Entry to Java (ushtrime)', 0, ['g1', 'g2']],
    ]);
    assert.deepEqual(updated, ['JAVA', 'JAVAU']);
  });

  test('nothing is created when the exercise code is taken or a group does not exist', async () => {
    const { service, saved } = courseAdmin();
    await assert.rejects(service.create(admin, { ...java, code: 'OLD', withExercises: true }), InvalidStateError);
    await assert.rejects(service.create(admin, { ...java, groupIds: ['g1', 'none'] }), InvalidInputError);
    await assert.rejects(service.create(admin, { ...java, groupIds: ['g1', 'g1'] }), InvalidInputError);
    assert.equal(saved.length, 0);
  });

  test('enrollments are updated only when the groups are sent', async () => {
    const { service, updated } = courseAdmin();
    await service.update(admin, 'c1', { name: 'New name' });
    assert.deepEqual(updated, []);
    await service.update(admin, 'c1', { groupIds: [] });
    assert.deepEqual(updated, ['c1']);
  });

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

// ---------- enrollments that follow the group ----------

describe('GroupEnrollmentService', () => {
  /** `wanted` and `current` as "student/course" and "student/course/status/source". */
  async function update(wanted, current) {
    const applied = [];
    const name = ({ studentId, courseId }) => `${studentId}/${courseId}`;
    const read = (text) => {
      const [studentId, courseId, status, source] = text.split('/');
      return { studentId, courseId, status, source };
    };
    const service = new GroupEnrollmentService({
      courses: {
        findGroupCourses: async () => wanted.map(read),
        findEnrollments: async () => current.map(read),
        applyGroupEnrollments: async ({ enroll, drop }) => applied.push([enroll.map(name), drop.map(name)]),
      },
    });
    await service.updateStudents(['s1']);
    return applied[0] ?? null;
  }

  test('a new group: joins its courses, leaves the old group\'s, shared courses stay', async () => {
    const current = ['s1/old/ACTIVE/GROUP', 's1/shared/ACTIVE/GROUP'];
    assert.deepEqual(await update(['s1/new', 's1/shared'], current), [['s1/new'], ['s1/old']]);
  });

  test('back in the old group: its courses become active again', async () => {
    assert.deepEqual(await update(['s1/old'], ['s1/old/DROPPED/GROUP']), [['s1/old'], []]);
  });

  test('what an admin did by hand stays: courses added, and courses the student was taken out of', async () => {
    assert.equal(await update(['s1/out'], ['s1/extra/ACTIVE/MANUAL', 's1/out/DROPPED/MANUAL']), null);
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
      findSemester: async (id) => (id === 's1' ? SEMESTER : null),
      updateSemester: async (id, data) => {
        calls.push('save');
        return { id, ...data };
      },
    };
    const calls = []; // what happens when a semester is saved, in order
    const sessions = {
      clash: false,
      checkSemesterCalendar: async () => {
        calls.push('check');
        if (sessions.clash) throw new InvalidStateError('Salla A1 është e zënë.');
      },
      updateSemesterSessions: async () => {
        calls.push('update');
        return { created: 4, removed: 0 };
      },
    };
    return { service: new CampusAdminService({ campus, sessions, audit: log }), log, sessions, calls };
  }
  const SEMESTER = {
    id: 's1',
    name: 'S',
    startDate: new Date('2026-10-01T00:00:00Z'),
    endDate: new Date('2027-01-31T00:00:00Z'),
    teachingWeeks: 15,
    holidays: [new Date('2026-12-25T00:00:00Z')],
  };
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

  test('a semester has 12 teaching weeks unless the admin says otherwise, and they fit in it', async () => {
    const base = { name: 'S', startDate: '2026-10-01', endDate: '2027-01-31' };
    assert.equal((await service.saveSemester(admin, null, base)).teachingWeeks, 12);
    assert.equal((await service.saveSemester(admin, null, { ...base, teachingWeeks: 15 })).teachingWeeks, 15);
    await assert.rejects(service.saveSemester(admin, null, { ...base, teachingWeeks: 0 }), InvalidInputError);
    await assert.rejects(service.saveSemester(admin, null, { ...base, endDate: '2026-11-30' }), InvalidInputError);
  });

  test('changing the start, weeks or holidays of a semester updates its sessions; a new name does not', async () => {
    const same = { name: 'S', startDate: '2026-10-01', endDate: '2027-01-31', holidays: ['2026-12-25'] }; // 15 weeks kept
    for (const change of [{ startDate: '2026-10-05' }, { teachingWeeks: 14 }, { holidays: [] }]) {
      const s = campusAdmin();
      const saved = await s.service.saveSemester(admin, 's1', { ...same, ...change });
      assert.deepEqual(s.calls, ['check', 'save', 'update']);
      assert.deepEqual(saved.sessions, { created: 4, removed: 0 });
    }
    const renamed = campusAdmin();
    await renamed.service.saveSemester(admin, 's1', { ...same, name: 'Tjetër' });
    assert.deepEqual(renamed.calls, ['save']);

    const clash = campusAdmin();
    clash.sessions.clash = true;
    await assert.rejects(clash.service.saveSemester(admin, 's1', { ...same, holidays: [] }), InvalidStateError);
    assert.deepEqual(clash.calls, ['check']); // nothing is saved
  });
});
