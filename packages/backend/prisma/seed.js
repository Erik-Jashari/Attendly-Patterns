/* global process, console, URL */
// Test data for development and for the hosted demo (docs/hosting.md). Safe to run again: it resets the test sessions.
// Every account logs in as <id>@attendly.test. The password is the one in the README, or the account's line in
// SEED_PASSWORDS ("<id>=<password>" per line; "dev-others" is for every account without a line of its own).
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { slotData } from '../src/business/sessions/lesson-records.js';
import { TimetableSessionFactory } from '../src/business/sessions/TimetableSessionFactory.js';
import { Database } from '../src/common/database/prisma.client.js';
import { SessionsRepository } from '../src/data/sessions/SessionsRepository.js';

if (process.env.NODE_ENV === 'production') throw new Error('The seed is for development only.');

const db = Database.getClient();

const README_PASSWORD = 'attendly123';
const passwords = new Map(
  (process.env.SEED_PASSWORDS ?? '')
    .split(/\r?\n/)
    .filter((line) => line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]),
);
const passwordOf = (id) => passwords.get(id) || passwords.get('dev-others') || README_PASSWORD;

// On a public address nobody may keep the README password. Checked before anything is saved.
const ACCOUNTS = [
  'dev-admin', 'dev-professor', 'dev-professor-2', 'dev-assistant',
  'dev-student', 'dev-student-2', 'dev-student-3', 'dev-g1a', 'dev-g6a', 'dev-g2a', 'dev-gfe',
];
const LOCAL_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const hosted = Boolean(process.env.PUBLIC_URL) && !LOCAL_HOST.test(new URL(process.env.PUBLIC_URL).hostname);
if (hosted) {
  const open = ACCOUNTS.filter((id) => passwordOf(id) === README_PASSWORD);
  if (open.length > 0) {
    console.error(`Nothing was saved. This site is public, so these accounts need a password in SEED_PASSWORDS: ${open.join(', ')}.`);
    console.error('See "Reset the demo data" in docs/hosting.md.');
    process.exit(1);
  }
}
const hashes = new Map(await Promise.all(ACCOUNTS.map(async (id) => [id, await bcrypt.hash(passwordOf(id), 10)])));

const upsert = (model, data) =>
  db[model].upsert({ where: { id: data.id }, create: data, update: data });

const person = (id, firstName, lastName, role, extra = {}) => ({
  id,
  firstName,
  lastName,
  role,
  email: `${id}@attendly.test`,
  passwordHash: hashes.get(id),
  isActive: true,
  mustChangePassword: false,
  failedLoginAttempts: 0,
  lockedUntil: null,
  // 2FA off again: an admin sets it up at the next login (MFA_REQUIRED_ROLES). On a public address it stays on.
  ...(!hosted && { totpSecret: null, totpEnabled: false, totpLastStep: null }),
  ...extra,
});

// Locations. Peja and Prizren have no GPS point yet, so scans there are not checked for location.
const location = async (name, groupPrefix, position = {}) => {
  const data = { name, groupPrefix, ...position };
  return (await db.location.upsert({ where: { name }, create: data, update: data })).id;
};
const dukagjini = await location('UBT Dukagjini', 'G', { latitude: 42.6534839, longitude: 21.1466426, radiusMeters: 60 });
const ferizaj = await location('UBT Ferizaj', 'GF', { latitude: 42.367932, longitude: 21.155486, radiusMeters: 60 });
await location('UBT Peja', 'GP');
await location('UBT Prizren', 'GPZ');

// The department and the directions of year 3, with their groups. An older seed had the department's
// name in short, and the migration made a department of it: rename that one.
const departmentName = 'Shkenca Kompjuterike dhe Inxhinieri';
if (!(await db.department.findUnique({ where: { name: departmentName } }))) {
  await db.department.updateMany({ where: { name: 'Shkenca Kompjuterike' }, data: { name: departmentName } });
}
const department = await db.department.upsert({ where: { name: departmentName }, create: { name: departmentName }, update: {} });
const yearKey = { departmentId: department.id, number: 3 };
const { id: studyYearId } = await db.studyYear.upsert({ where: { departmentId_number: yearKey }, create: yearKey, update: {} });

/** Group name → id. */
const groups = {};
const group = async (name, locationId, directionId = null) => {
  const key = { locationId, studyYearId, name };
  const row = await db.studyGroup.upsert({
    where: { locationId_studyYearId_name: key },
    create: { ...key, directionId },
    update: { directionId },
  });
  groups[name] = row.id;
};
const directions = {
  'Inxhinieri e Sistemeve Softuerike': ['G1a', 'G6a'],
  'Inxhinieria e të Dhënave & Inteligjenca Artificiale': ['G2a', 'G4a'],
  'Siguria Kibernetike': ['G3a', 'G4b'],
  'Inxhinieri e Komunikimit': ['G6c'],
  'Programimi në Web & Mobile': ['G6b'],
};
for (const [name, groupNames] of Object.entries(directions)) {
  const key = { studyYearId, name };
  const direction = await db.direction.upsert({ where: { studyYearId_name: key }, create: key, update: {} });
  for (const groupName of groupNames) await group(groupName, dukagjini, direction.id);
}
await group('GFE', ferizaj); // Ferizaj has no directions yet

await upsert('user', person('dev-admin', 'Test', 'Administratori', 'ADMIN'));
await upsert('user', person('dev-professor', 'Test', 'Profesori', 'PROFESSOR', { title: 'Prof. Dr.', department: departmentName, departmentId: department.id }));
// Holds the exercises JAVA301U.
await upsert('user', person('dev-assistant', 'Test', 'Asistenti', 'PROFESSOR', { staffType: 'ASSISTANT', department: departmentName, departmentId: department.id }));
await upsert('user', person('dev-professor-2', 'Dytë', 'Profesori', 'PROFESSOR', { title: 'Dr.', department: departmentName, departmentId: department.id }));
const student = (n) => ({ studentNumber: `2400${n}`, program: 'Shkenca Kompjuterike', yearOfStudy: 2 });
await upsert('user', person('dev-student', 'Test', 'Studenti', 'STUDENT', student(1)));
// Never scans, so closing the session marks this one ABSENT.
await upsert('user', person('dev-student-2', 'Test', 'Mungesa', 'STUDENT', student(2)));
// A third student, e.g. to try scanning from another student's phone.
await upsert('user', person('dev-student-3', 'Test', 'Shoku', 'STUDENT', student(3)));

// The current semester, with two holidays (no lessons on them).
const semester = {
  id: 'dev-semester',
  name: '2026/27 Dimëror',
  startDate: new Date('2026-10-01T00:00:00Z'),
  endDate: new Date('2027-01-31T00:00:00Z'),
  teachingWeeks: 18, // more than the usual 12, so there are lessons until the end of January
  holidays: [new Date('2026-12-25T00:00:00Z'), new Date('2027-01-01T00:00:00Z')],
};
await upsert('semester', semester);

// Rooms (page "Sallat"). D101 exists in two locations.
await upsert('room', { id: 'dev-room-a1', name: 'A1', locationId: ferizaj, capacity: 40 });
await upsert('room', { id: 'dev-room-b2', name: 'B2', locationId: dukagjini, capacity: 80 });
await upsert('room', { id: 'dev-room-d101', name: 'D101', locationId: dukagjini, capacity: 80 });
await upsert('room', { id: 'dev-room-d102', name: 'D102', locationId: dukagjini, capacity: 40 });
await upsert('room', { id: 'dev-room-d103', name: 'D103', locationId: dukagjini, capacity: 40 });
await upsert('room', { id: 'dev-room-f-d101', name: 'D101', locationId: ferizaj, capacity: 40 });

const course = {
  id: 'dev-course',
  code: 'DEV101',
  name: 'Lënda testuese',
  semesterId: semester.id,
  credits: 6,
  maxAbsences: 3,
  lateAfterMinutes: 15,
  requireLocation: false, // turn on in the admin area to try the geofence
};
const professors = { connect: { id: 'dev-professor' } };
await db.course.upsert({
  where: { id: course.id },
  create: { ...course, professors },
  update: { ...course, professors },
});

// Scanning rules of DEV101: Standard (5 s codes, two in a row) with location off, so a scan
// works from anywhere. The professor changes them under "Rregullat e skanimit".
const security = { level: 'STANDARD', overrides: { location: false } };
const saveSecurity = (courseId, professorId, absenceLimit = 'COURSE') => {
  const data = { ...security, absenceLimit, ownMaxAbsences: null };
  return db.courseSecurity.upsert({
    where: { courseId_professorId: { courseId, professorId } },
    create: { courseId, professorId, ...data },
    update: data,
  });
};
await saveSecurity(course.id, 'dev-professor');

// The third student enrolled at the semester start and has no phone yet: their first scan is a late
// registration and goes to review. The others keep the date of the first seed (two weeks to register).
const enrolledAt = { 'dev-student-3': semester.startDate };
for (const studentId of ['dev-student', 'dev-student-2', 'dev-student-3']) {
  await db.enrollment.upsert({
    where: { studentId_courseId: { studentId, courseId: course.id } },
    create: { studentId, courseId: course.id, enrolledAt: enrolledAt[studentId] },
    update: { status: 'ACTIVE', enrolledAt: enrolledAt[studentId] },
  });
}

/** A visit that is about to be deleted no longer covers the missed session: that one is an absence again. */
const uncover = (sessionId) =>
  db.attendanceRecord.updateMany({ where: { coveredBy: { sessionId } }, data: { status: 'ABSENT', coveredById: null } });

// Forget the previous test run.
const sessionId = { in: ['dev-session', 'dev-session-b2'] };
await db.justification.deleteMany({ where: { record: { sessionId } } });
await db.attendanceRecord.deleteMany({ where: { sessionId } });
await db.scanAttempt.deleteMany({ where: { sessionId } });
await db.qrToken.deleteMany({ where: { sessionId } });
await db.secondCheckConfirmation.deleteMany({ where: { sessionId } });
await db.headcount.deleteMany({ where: { sessionId } });
// The test students' phones: the next scan registers them again (anti-fraud device binding).
await db.device.deleteMany({ where: { studentId: { in: ['dev-student', 'dev-student-2', 'dev-student-3'] } } });
await db.passkey.deleteMany({ where: { studentId: { in: ['dev-student', 'dev-student-2', 'dev-student-3'] } } });

// Two sessions today (local date, as the professor page asks for it), one per room, starting now, for 2 hours.
const now = new Date();
const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
const testSession = (id, roomId) => ({
  id,
  courseId: course.id,
  professorId: 'dev-professor',
  date: today,
  startTime: now,
  endTime: new Date(now.getTime() + 2 * 60 * 60 * 1000),
  roomId,
  lateAfterMinutes: course.lateAfterMinutes,
  status: 'SCHEDULED',
  openedAt: null,
  closedAt: null,
  cancelReason: null,
  security: Prisma.DbNull,
  secondCheckAt: null,
});
await upsert('classSession', testSession('dev-session', 'dev-room-a1'));
await upsert('classSession', testSession('dev-session-b2', 'dev-room-b2'));

// A weekly timetable for DEV101 (Monday and Wednesday). The admin page "Orari" generates
// the semester's sessions from it with one click.
const slot = (id, weekday, startTime, endTime, roomId) => ({
  id,
  courseId: course.id,
  professorId: 'dev-professor',
  semesterId: semester.id,
  roomId,
  weekday,
  startTime,
  endTime,
});
await upsert('timetableSlot', slot('dev-slot-mon', 1, '10:00', '11:30', 'dev-room-a1'));
await upsert('timetableSlot', slot('dev-slot-wed', 3, '12:00', '13:30', 'dev-room-b2'));

// A closed session two days ago, so there are absences to justify: dev-student and dev-student-2
// were absent, dev-student-3 was present. Running the seed again resets it and its justifications.
const pastId = 'dev-session-past';
await db.justification.deleteMany({ where: { sessionId: pastId } });
await db.attendanceRecord.deleteMany({ where: { sessionId: pastId } });
const pastStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2, 10, 0);
await upsert('classSession', {
  id: pastId,
  courseId: course.id,
  professorId: 'dev-professor',
  date: new Date(Date.UTC(pastStart.getFullYear(), pastStart.getMonth(), pastStart.getDate())),
  startTime: pastStart,
  endTime: new Date(pastStart.getTime() + 90 * 60 * 1000),
  roomId: 'dev-room-a1',
  lateAfterMinutes: course.lateAfterMinutes,
  status: 'CLOSED',
  openedAt: pastStart,
  closedAt: new Date(pastStart.getTime() + 90 * 60 * 1000),
  cancelReason: null,
});
await db.attendanceRecord.createMany({
  data: [
    { sessionId: pastId, studentId: 'dev-student', status: 'ABSENT', method: 'SYSTEM' },
    { sessionId: pastId, studentId: 'dev-student-2', status: 'ABSENT', method: 'SYSTEM' },
    { sessionId: pastId, studentId: 'dev-student-3', status: 'PRESENT', method: 'QR', scannedAt: new Date(pastStart.getTime() + 3 * 60 * 1000) },
  ],
});
// Five weeks of closed DEV101 sessions before this week (Monday 10:00 in A1, Wednesday 12:00 in B2),
// so the reports have a trend, a heatmap and students near the limit (max 3):
// dev-student and dev-student-2 end with 2 unexcused absences (WARNING) together with dev-session-past.
// Closing today's session without dev-student-2 scanning then sends a limit warning.
const mondayThisWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
/** Exceptions to PRESENT, per session id: studentId → status. */
const history = {
  'dev-history-5-mon': { 'dev-student': 'ABSENT' },
  'dev-history-4-mon': { 'dev-student-2': 'LATE', 'dev-student-3': 'EXCUSED' },
  'dev-history-3-wed': { 'dev-student-2': 'ABSENT' },
  'dev-history-2-mon': { 'dev-student-3': 'LATE' },
  'dev-history-2-wed': { 'dev-student': 'LATE' },
  'dev-history-1-mon': { 'dev-student-2': 'LATE' },
};
const historyIds = [];
for (let weeksAgo = 5; weeksAgo >= 1; weeksAgo -= 1) {
  for (const [day, dayOffset, hour, roomId] of [['mon', 0, 10, 'dev-room-a1'], ['wed', 2, 12, 'dev-room-b2']]) {
    const id = `dev-history-${weeksAgo}-${day}`;
    historyIds.push(id);
    const start = new Date(mondayThisWeek);
    start.setDate(start.getDate() - 7 * weeksAgo + dayOffset);
    start.setHours(hour, 0, 0, 0);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    await db.justification.deleteMany({ where: { sessionId: id } });
    await db.attendanceRecord.deleteMany({ where: { sessionId: id } });
    await upsert('classSession', {
      id,
      courseId: course.id,
      professorId: 'dev-professor',
      date: new Date(Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())),
      startTime: start,
      endTime: end,
      roomId,
      lateAfterMinutes: course.lateAfterMinutes,
      status: 'CLOSED',
      openedAt: start,
      closedAt: end,
      cancelReason: null,
    });
    await db.attendanceRecord.createMany({
      data: ['dev-student', 'dev-student-2', 'dev-student-3'].map((studentId) => {
        const status = history[id]?.[studentId] ?? 'PRESENT';
        const scanned = status === 'PRESENT' || status === 'LATE';
        return {
          sessionId: id,
          studentId,
          status,
          method: scanned ? 'QR' : 'SYSTEM',
          scannedAt: scanned ? new Date(start.getTime() + (status === 'LATE' ? 25 : 4) * 60 * 1000) : null,
        };
      }),
    });
  }
}

// ---------- groups: a shared course, a course with exercises, and a visit to another group ----------
// DEV101 above has no groups: its sessions are for the whole course.

const groupStudents = { 'dev-g1a': 'G1a', 'dev-g6a': 'G6a', 'dev-g2a': 'G2a', 'dev-gfe': 'GFE' };
let number = 11;
for (const [id, groupName] of Object.entries(groupStudents)) {
  const extra = { program: null, yearOfStudy: 3, homeGroupId: groups[groupName], paymentOverdue: id === 'dev-g1a' };
  await upsert('user', person(id, 'Studenti', groupName, 'STUDENT', { ...student(number), ...extra }));
  number += 1;
}

// DSS301 is one course for three directions and two cities, with two professors.
// JAVA301 has its exercises as a separate course with the same groups.
const groupCourses = [
  { id: 'dev-dss', code: 'DSS301', name: 'Dizajni i Sistemit të Softuerit', professorIds: ['dev-professor', 'dev-professor-2'], groupNames: ['G1a', 'G6a', 'G2a', 'GFE'] },
  { id: 'dev-java', code: 'JAVA301', name: 'Entry to Java', professorIds: ['dev-professor-2'], groupNames: ['G1a', 'G6a'] },
  { id: 'dev-java-ex', code: 'JAVA301U', name: 'Entry to Java (ushtrime)', professorIds: ['dev-assistant'], groupNames: ['G1a', 'G6a'] },
];
for (const { professorIds, groupNames, ...fields } of groupCourses) {
  const data = { ...course, ...fields, professors: { connect: professorIds.map((id) => ({ id })) } };
  await db.course.upsert({ where: { id: fields.id }, create: data, update: data });
  for (const professorId of professorIds) await saveSecurity(fields.id, professorId);
  await db.courseGroup.createMany({
    data: groupNames.map((name) => ({ courseId: fields.id, groupId: groups[name] })),
    skipDuplicates: true,
  });
  const studentIds = Object.keys(groupStudents).filter((id) => groupNames.includes(groupStudents[id]));
  for (const studentId of studentIds) {
    await db.enrollment.upsert({
      where: { studentId_courseId: { studentId, courseId: fields.id } },
      create: { studentId, courseId: fields.id, source: 'GROUP' },
      update: { status: 'ACTIVE', source: 'GROUP' },
    });
  }
}

// Two professors share DSS301: dev-professor uses the course's absence limit, dev-professor-2 has none.
await saveSecurity('dev-dss', 'dev-professor-2', 'NONE');

// dev-g2a is banned from dev-professor-2's sessions of DSS301 (dev-dss-today is one), not from dev-professor's.
await db.courseBan.deleteMany({ where: { courseId: { startsWith: 'dev-' } } });
await db.courseBan.create({
  data: { courseId: 'dev-dss', professorId: 'dev-professor-2', studentId: 'dev-g2a', reason: 'Ka penguar mësimin disa herë.' },
});

const groupSlot = async (id, weekday, startTime, endTime, roomId, courseId, professorId, groupNames) => {
  await upsert('timetableSlot', { ...slot(id, weekday, startTime, endTime, roomId), courseId, professorId });
  await db.timetableSlotGroup.deleteMany({ where: { slotId: id } });
  await db.timetableSlotGroup.createMany({ data: groupNames.map((name) => ({ slotId: id, groupId: groups[name] })) });
};
await groupSlot('dev-slot-dss-tue', 2, '10:00', '11:30', 'dev-room-d101', 'dev-dss', 'dev-professor', ['G1a', 'G2a']); // two directions, one lesson
await groupSlot('dev-slot-dss-thu', 4, '10:00', '11:30', 'dev-room-d101', 'dev-dss', 'dev-professor-2', ['G6a']);
await groupSlot('dev-slot-dss-fri', 5, '10:00', '11:30', 'dev-room-f-d101', 'dev-dss', 'dev-professor-2', ['GFE']);
await groupSlot('dev-slot-java', 3, '10:00', '11:30', 'dev-room-d102', 'dev-java', 'dev-professor-2', ['G1a', 'G6a']);
await groupSlot('dev-slot-java-ex', 3, '11:45', '12:30', 'dev-room-d102', 'dev-java-ex', 'dev-assistant', ['G1a', 'G6a']);

// Sessions of these lessons that exist for today follow them: the exercises now belong to the assistant, and
// sessions made while the server ran in UTC started an hour late. The later ones are made again at the end.
const ofTheseLessons = { timetableSlotId: { startsWith: 'dev-slot-' }, status: 'SCHEDULED' };
const lessonsToday = await db.classSession.findMany({
  where: { ...ofTheseLessons, moveId: null, date: today },
  include: { timetableSlot: true },
});
for (const { id, date, timetableSlot } of lessonsToday) {
  await db.classSession.update({
    where: { id },
    data: {
      professorId: timetableSlot.professorId,
      startTime: TimetableSessionFactory.at(date, timetableSlot.startTime),
      endTime: TimetableSessionFactory.at(date, timetableSlot.endTime),
    },
  });
}

// Start again from no scans in the sessions below.
const groupSessionIds = {
  in: ['dev-dss-tue', 'dev-dss-thu', 'dev-dss-fri', 'dev-dss-today', 'dev-dss-today-2', 'dev-java-ex-today'],
};
await db.justification.deleteMany({ where: { sessionId: groupSessionIds } });
await uncover(groupSessionIds);
await db.attendanceRecord.deleteMany({ where: { sessionId: groupSessionIds } });
await db.scanAttempt.deleteMany({ where: { sessionId: groupSessionIds } });
await db.qrToken.deleteMany({ where: { sessionId: groupSessionIds } });
await db.secondCheckConfirmation.deleteMany({ where: { sessionId: groupSessionIds } });
await db.headcount.deleteMany({ where: { sessionId: groupSessionIds } });
const groupStudentIds = { in: Object.keys(groupStudents) };
await db.device.deleteMany({ where: { studentId: groupStudentIds } });
await db.passkey.deleteMany({ where: { studentId: groupStudentIds } });

const groupSession = async (data, groupNames) => {
  await upsert('classSession', data);
  await db.sessionGroup.deleteMany({ where: { sessionId: data.id } });
  await db.sessionGroup.createMany({ data: groupNames.map((name) => ({ sessionId: data.id, groupId: groups[name] })) });
};
// Last week's DSS301 sessions, closed.
const lastWeek = async (id, dayOffset, roomId, professorId, groupNames) => {
  const start = new Date(mondayThisWeek);
  start.setDate(start.getDate() - 7 + dayOffset);
  start.setHours(10, 0, 0, 0);
  const end = new Date(start.getTime() + 90 * 60 * 1000);
  await groupSession(
    {
      ...testSession(id, roomId),
      courseId: 'dev-dss',
      professorId,
      date: new Date(Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())),
      startTime: start,
      endTime: end,
      status: 'CLOSED',
      openedAt: start,
      closedAt: end,
    },
    groupNames,
  );
  return (studentId, extra = {}) => ({
    sessionId: id,
    studentId,
    homeGroupId: groups[groupStudents[studentId]],
    status: 'PRESENT',
    method: 'QR',
    scannedAt: new Date(start.getTime() + 4 * 60 * 1000),
    ...extra,
  });
};
const tuesday = await lastWeek('dev-dss-tue', 1, 'dev-room-d101', 'dev-professor', ['G1a', 'G2a']);
const thursday = await lastWeek('dev-dss-thu', 3, 'dev-room-d101', 'dev-professor-2', ['G6a']);
const friday = await lastWeek('dev-dss-fri', 4, 'dev-room-f-d101', 'dev-professor-2', ['GFE']);
// dev-g1a missed Tuesday and followed Thursday's lecture with G6a, which covers it.
const visit = await db.attendanceRecord.create({ data: thursday('dev-g1a') });
await db.attendanceRecord.createMany({
  data: [
    tuesday('dev-g2a'),
    tuesday('dev-g1a', { status: 'COVERED', method: 'SYSTEM', scannedAt: null, coveredById: visit.id }),
    thursday('dev-g6a'),
    friday('dev-gfe'),
  ],
});
// Today: one lesson for two groups. dev-g6a and dev-gfe can scan in it as visitors.
await groupSession(
  { ...testSession('dev-dss-today', 'dev-room-d101'), courseId: 'dev-dss', professorId: 'dev-professor-2' },
  ['G1a', 'G2a'],
);
// The same course today with the other professor: dev-g2a is banned from the session above and may scan here.
await groupSession({ ...testSession('dev-dss-today-2', 'dev-room-d103'), courseId: 'dev-dss' }, ['G6a']);
// The assistant's exercises today.
await groupSession(
  { ...testSession('dev-java-ex-today', 'dev-room-d102'), courseId: 'dev-java-ex', professorId: 'dev-assistant' },
  ['G1a', 'G6a'],
);

// DEV101 is moved next week only: from Monday 10:00 in A1 to Tuesday 14:00 in B2.
const nextWeek = (dayOffset, hour = 0, minute = 0) =>
  new Date(mondayThisWeek.getFullYear(), mondayThisWeek.getMonth(), mondayThisWeek.getDate() + 7 + dayOffset, hour, minute);
const utcDay = (date) => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
const nextMonday = utcDay(nextWeek(0));
// The session may exist already, from an earlier seed, and may have been opened or cancelled since.
const replaced = { timetableSlotId: 'dev-slot-mon', originalDate: nextMonday };
await db.justification.deleteMany({ where: { record: { session: replaced } } });
await db.attendanceRecord.deleteMany({ where: { session: replaced } });
await db.qrToken.deleteMany({ where: { session: replaced } });
await db.classSession.deleteMany({ where: replaced });
await db.timetableMove.deleteMany({ where: { slotId: { startsWith: 'dev-slot-' } } });
await db.timetableMove.create({
  data: {
    slotId: 'dev-slot-mon',
    firstWeek: nextMonday,
    lastWeek: nextMonday,
    weekday: 2,
    startTime: '14:00',
    endTime: '15:30',
    roomId: 'dev-room-b2',
  },
});

// The lessons get their sessions, as when the admin saves them, but from tomorrow on: today has its own ones above.
const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
await db.classSession.deleteMany({ where: { ...ofTheseLessons, date: { gte: tomorrow } } });
const sessionsRepository = new SessionsRepository(db);
const lessons = (await sessionsRepository.findSlots(semester.id)).filter(({ id }) => id.startsWith('dev-slot-'));
const planned = new TimetableSessionFactory().create(semester, lessons.map(slotData), tomorrow);
const { created } = await sessionsRepository.applyTimetable({ create: planned, update: [], removeIds: [] });

// Start every test run with an empty bell, and with no professor told about a student over the limit yet.
await db.enrollment.updateMany({ where: { studentId: { startsWith: 'dev-' } }, data: { overLimitNotifiedAt: null } });
await db.notification.deleteMany({ where: { userId: { startsWith: 'dev-' } } });

await Database.disconnect();
console.log(`Seeded: five sessions for today, one closed two days ago and ${historyIds.length} closed in the last weeks.`);
console.log(`The timetable has ${created} sessions from tomorrow to the end of the semester.`);
console.log(`Log in (password: ${passwords.size > 0 ? 'from SEED_PASSWORDS' : README_PASSWORD}) as`);
console.log('dev-admin@attendly.test, dev-professor@attendly.test or dev-student@attendly.test.');
console.log('With groups: dev-professor-2, dev-assistant, dev-g1a, dev-g6a, dev-g2a and dev-gfe (@attendly.test).');
console.log(`The admin must set up 2FA (an authenticator app) at the first login.${hosted ? ' If it was on before, it still is.' : ''}`);
