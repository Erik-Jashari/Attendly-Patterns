/* global process, console */
// Development data for manual testing. Safe to run again: it resets the test session.
// Every account logs in as <id>@attendly.test with the password below.
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { Database } from '../src/common/database/prisma.client.js';

if (process.env.NODE_ENV === 'production') throw new Error('The seed is for development only.');

const db = Database.getClient();
const passwordHash = await bcrypt.hash('attendly123', 10);

const upsert = (model, data) =>
  db[model].upsert({ where: { id: data.id }, create: data, update: data });

const person = (id, firstName, lastName, role, extra = {}) => ({
  id,
  firstName,
  lastName,
  role,
  email: `${id}@attendly.test`,
  passwordHash,
  isActive: true,
  mustChangePassword: false,
  failedLoginAttempts: 0,
  lockedUntil: null,
  // 2FA off again: an admin sets it up at the next login (MFA_REQUIRED_ROLES).
  totpSecret: null,
  totpEnabled: false,
  totpLastStep: null,
  ...extra,
});

await upsert('user', person('dev-admin', 'Test', 'Administratori', 'ADMIN'));
await upsert('user', person('dev-professor', 'Test', 'Profesori', 'PROFESSOR', { title: 'Prof. Dr.', department: 'Shkenca Kompjuterike' }));
const student = (n) => ({ studentNumber: `2400${n}`, program: 'Shkenca Kompjuterike', yearOfStudy: 2 });
await upsert('user', person('dev-student', 'Test', 'Studenti', 'STUDENT', student(1)));
// Never scans, so closing the session marks this one ABSENT.
await upsert('user', person('dev-student-2', 'Test', 'Mungesa', 'STUDENT', student(2)));
// A third student, e.g. to try scanning from another student's phone.
await upsert('user', person('dev-student-3', 'Test', 'Shoku', 'STUDENT', student(3)));

// The current semester, with two holidays (no sessions are generated on them).
const semester = {
  id: 'dev-semester',
  name: '2026/27 Dimëror',
  startDate: new Date('2026-10-01T00:00:00Z'),
  endDate: new Date('2027-01-31T00:00:00Z'),
  holidays: [new Date('2026-12-25T00:00:00Z'), new Date('2027-01-01T00:00:00Z')],
};
await upsert('semester', semester);

// Rooms with a position, for the geofence check (change them in the admin area, page "Sallat").
await upsert('room', { id: 'dev-room-a1', name: 'A1', building: 'UBT Ferizaj', latitude: 42.367932, longitude: 21.155486, radiusMeters: 60, capacity: 40 });
await upsert('room', { id: 'dev-room-b2', name: 'B2', building: 'UBT Dukagjini', latitude: 42.6534839, longitude: 21.1466426, radiusMeters: 60, capacity: 80 });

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
await db.courseSecurity.upsert({
  where: { courseId: course.id },
  create: { courseId: course.id, ...security },
  update: security,
});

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

// Start every test run with an empty bell.
await db.notification.deleteMany({ where: { userId: { startsWith: 'dev-' } } });

await Database.disconnect();
console.log(`Seeded: one session for today, one closed two days ago and ${historyIds.length} closed in the last weeks.`);
console.log('Log in (password: attendly123) as');
console.log('dev-admin@attendly.test, dev-professor@attendly.test or dev-student@attendly.test.');
console.log('The admin must set up 2FA (an authenticator app) at the first login.');
