import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
/* global fetch */
import ExcelJS from 'exceljs';
import express from 'express';
import { AbsenceLimitWarner } from '../src/business/reports/AbsenceLimitWarner.js';
import { AttendanceCalculator } from '../src/business/reports/AttendanceCalculator.js';
import { AttendanceReport } from '../src/business/reports/AttendanceReport.js';
import { CsvReportExporter } from '../src/business/reports/CsvReportExporter.js';
import { PdfReportExporter } from '../src/business/reports/PdfReportExporter.js';
import { LimitStatus } from '../src/business/reports/LimitStatus.js';
import { ReportsService } from '../src/business/reports/ReportsService.js';
import { StudentSummary } from '../src/business/reports/StudentSummary.js';
import { XlsxReportExporter } from '../src/business/reports/XlsxReportExporter.js';
import { CourseTeaching } from '../src/business/sessions/CourseTeaching.js';
import { ReportsRepository } from '../src/data/reports/ReportsRepository.js';
import { createToken } from '../src/common/auth/token.js';
import { DomainErrorCode } from '../src/common/errors/domain-errors.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { HeadcountController } from '../src/presentation/reports/HeadcountController.js';
import { ReportsController } from '../src/presentation/reports/ReportsController.js';
import { ReportsRoutes } from '../src/presentation/reports/ReportsRoutes.js';

const calc = new AttendanceCalculator();
const records = (...statuses) => statuses.map((status) => ({ status }));

// ---------- AttendanceCalculator.attendanceRate ----------

test('attendanceRate: (PRESENT + LATE) / (PRESENT + LATE + ABSENT) × 100', () => {
  assert.equal(calc.attendanceRate(records('PRESENT', 'LATE', 'ABSENT', 'PRESENT')), 75);
});

test('attendanceRate: EXCUSED records do not count', () => {
  assert.equal(calc.attendanceRate(records('PRESENT', 'EXCUSED', 'EXCUSED', 'ABSENT')), 50);
});

test('attendanceRate: rounded to one decimal', () => {
  assert.equal(calc.attendanceRate(records('PRESENT', 'PRESENT', 'ABSENT')), 66.7);
});

test('attendanceRate: null when there is nothing to count', () => {
  assert.equal(calc.attendanceRate([]), null);
  assert.equal(calc.attendanceRate(records('EXCUSED')), null);
});

// ---------- AttendanceCalculator.unexcusedAbsences ----------

test('unexcusedAbsences counts only ABSENT', () => {
  assert.equal(calc.unexcusedAbsences(records('ABSENT', 'EXCUSED', 'LATE', 'ABSENT')), 2);
});

// ---------- AttendanceCalculator.limitStatus ----------

test('limitStatus with maxAbsences = 3', () => {
  assert.equal(calc.limitStatus(0, 3), LimitStatus.OK);
  assert.equal(calc.limitStatus(1, 3), LimitStatus.OK);
  assert.equal(calc.limitStatus(2, 3), LimitStatus.WARNING); // one absence left
  assert.equal(calc.limitStatus(3, 3), LimitStatus.WARNING); // at the limit
  assert.equal(calc.limitStatus(4, 3), LimitStatus.OVER_LIMIT);
});

test('limitStatus with maxAbsences = 0 or 1: no absences is OK; without a limit everything is', () => {
  assert.equal(calc.limitStatus(0, 0), LimitStatus.OK);
  assert.equal(calc.limitStatus(1, 0), LimitStatus.OVER_LIMIT);
  assert.equal(calc.limitStatus(50, null), LimitStatus.OK);
  assert.equal(calc.limitStatus(0, 1), LimitStatus.OK);
  assert.equal(calc.limitStatus(1, 1), LimitStatus.WARNING);
  assert.equal(calc.limitStatus(2, 1), LimitStatus.OVER_LIMIT);
});

// ---------- «constant» value objects ----------

test('AttendanceReport cannot be changed after creation', () => {
  const student = new StudentSummary({
    studentId: 's1', studentNumber: '001', fullName: 'A B',
    present: 1, late: 0, absent: 0, excused: 0,
    attendanceRate: 100, unexcusedAbsences: 0, limitStatus: LimitStatus.OK,
  });
  const report = new AttendanceReport({
    courseId: 'k1', courseCode: 'SE101', courseName: 'Software',
    generatedAt: new Date(), periodFrom: new Date(), periodTo: new Date(),
    attendanceRate: 100, studentsOverLimit: 0, students: [student],
  });
  assert.throws(() => { 'use strict'; report.attendanceRate = 0; }, TypeError);
  assert.throws(() => report.students.push(student), TypeError);
  assert.throws(() => { student.absent = 5; }, TypeError);
});

// ---------- ReportsRepository (with a fake Prisma client) ----------

test('ReportsRepository.teachesCourse asks for the "teaches" link and returns a Boolean', async () => {
  let where;
  const db = { course: { count: async (q) => { where = q.where; return 1; } } };
  assert.equal(await new ReportsRepository(db).teachesCourse('p1', 'k1'), true);
  assert.deepEqual(where, { id: 'k1', professors: { some: { id: 'p1' } } });
});

test('ReportsRepository.findActiveStudents returns only the students of ACTIVE enrollments', async () => {
  let where;
  const student = { id: 's1', studentNumber: '001', firstName: 'A', lastName: 'B' };
  const homeGroup = { id: 'g1', name: 'G1a', direction: { name: 'Inxhinieri' }, location: { name: 'Prizren' } };
  const enrolled = [{ student: { ...student, homeGroup } }, { student: { ...student, homeGroup: null } }];
  const db = { enrollment: { findMany: async (q) => { where = q.where; return enrolled; } } };
  assert.deepEqual(await new ReportsRepository(db).findActiveStudents('k1'), [
    { ...student, group: { id: 'g1', name: 'G1a', direction: 'Inxhinieri', location: 'Prizren' } },
    { ...student, group: null },
  ]);
  assert.deepEqual(where, { courseId: 'k1', status: 'ACTIVE' });
});

test('ReportsRepository.findCoursesByIds does not query the database for an empty list', async () => {
  const db = { course: { findMany: async () => assert.fail('should not query') } };
  assert.deepEqual(await new ReportsRepository(db).findCoursesByIds([]), []);
});

// ---------- ReportsService (with fake repository, attendance and sessions) ----------

const day = (d) => new Date(`2026-12-${String(d).padStart(2, '0')}T00:00:00Z`);

/** The part of ReportsRepository that remembers who was reported over the limit. */
function overLimitNotices() {
  const told = new Set();
  return {
    async claimOverLimitNotice(_courseId, studentId) { return !told.has(studentId) && Boolean(told.add(studentId)); },
    async clearOverLimitNotices(_courseId, studentIds) { for (const id of studentIds) told.delete(id); },
  };
}

function setupReports() {
  // Course k1 (max 2 absences), taught by p1; two active students.
  const sessions = new Map([
    ['c1', { id: 'c1', courseId: 'k1', status: 'CLOSED', date: day(1), startTime: day(1) }],
    ['c2', { id: 'c2', courseId: 'k1', status: 'CLOSED', date: day(5), startTime: day(5) }],
    ['c3', { id: 'c3', courseId: 'k1', status: 'CLOSED', date: day(8), startTime: day(8) }],
    ['c4', { id: 'c4', courseId: 'k1', status: 'OPEN', date: day(9), startTime: day(9) }],
    ['c9', { id: 'c9', courseId: 'k2', status: 'CLOSED', date: day(6), startTime: day(6) }],
  ]);
  const records = [
    { id: 'r1', sessionId: 'c1', studentId: 's1', status: 'ABSENT' }, // before the period
    { id: 'r2', sessionId: 'c2', studentId: 's1', status: 'ABSENT' },
    { id: 'r3', sessionId: 'c3', studentId: 's1', status: 'ABSENT' },
    { id: 'r4', sessionId: 'c4', studentId: 's1', status: 'PRESENT' }, // OPEN: not counted
    { id: 'r5', sessionId: 'c1', studentId: 's2', status: 'PRESENT' },
    { id: 'r6', sessionId: 'c2', studentId: 's2', status: 'LATE' },
    { id: 'r7', sessionId: 'c3', studentId: 's2', status: 'EXCUSED' },
    { id: 'r8', sessionId: 'c9', studentId: 's1', status: 'PRESENT' }, // other course
  ];
  const getSessionCalls = [];
  const repository = {
    maxAbsences: 2, // of k1; tests may change it
    ownLimits: {}, // professor → own limit in k1, null = none
    async findCourse(id) {
      if (id === 'k1') return { id: 'k1', code: 'SE101', name: 'Software' };
      return null;
    },
    async findHomeGroupId() { return null; },
    ...overLimitNotices(),
    async findStudents(ids) { return (await this.findActiveStudents()).filter((s) => ids.includes(s.id)); },
    async findProfessors() { return []; },
    async findGroups() { return []; },
    async findAllCoursesWithStudents() {
      return [
        { id: 'k2', code: 'DB201', name: 'Databaza', professors: [], students: [{ id: 's1', groupId: null }] },
        { id: 'k1', code: 'SE101', name: 'Software', professors: ['Prof Dr'], students: [{ id: 's1', groupId: null }, { id: 's2', groupId: null }] },
      ];
    },
    async teachesCourse(professorId) { return professorId === 'p1'; },
    async findCoursesTaughtBy(professorId) {
      return professorId === 'p1' ? [{ id: 'k1', code: 'SE101', name: 'Software' }] : [];
    },
    async findActiveStudents() {
      return [
        { id: 's1', studentNumber: '001', firstName: 'Arta', lastName: 'Berisha' },
        { id: 's2', studentNumber: '002', firstName: 'Blerim', lastName: 'Gashi' },
      ];
    },
    async findCoursesByIds(ids) {
      const all = [
        { id: 'k1', code: 'SE101', name: 'Software' },
        { id: 'k2', code: 'DB201', name: 'Databaza' },
      ];
      return all.filter((c) => ids.includes(c.id));
    },
  };
  const attendance = {
    async getRecords(courseId, _from, to) {
      return records.filter((r) => {
        const s = sessions.get(r.sessionId);
        return s.courseId === courseId && s.date <= to;
      });
    },
    async getStudentRecords(studentId) {
      return records
        .filter((r) => r.studentId === studentId)
        .sort((a, b) => sessions.get(b.sessionId).date - sessions.get(a.sessionId).date);
    },
  };
  const sessionsService = {
    async getSession(id) { getSessionCalls.push(id); return sessions.get(id); },
    async getTeaching(courseId) {
      const limits = courseId === 'k2' ? { maxAbsences: 3 } : { maxAbsences: repository.maxAbsences, ownLimits: repository.ownLimits };
      return new CourseTeaching({ professorIds: ['p1', 'p9'], lessons: [], sessions: [], ...limits });
    },
  };
  const now = new Date('2026-12-13T12:00:00Z');
  const service = new ReportsService({ repository, attendance, sessions: sessionsService, now: () => now });
  return { service, getSessionCalls, now, repository };
}

test('generateReport: rate over the period, limit over the whole course up to "to"', async () => {
  const { service, now } = setupReports();
  const report = await service.generateReport('k1', 'p1', day(3), day(10));

  assert.equal(report.courseCode, 'SE101');
  assert.equal(report.generatedAt, now);
  const [s1, s2] = report.students;
  // s1: in the period ABSENT, ABSENT (c4 is OPEN); before it one more ABSENT → m = 3 > 2
  assert.deepEqual([s1.present, s1.absent, s1.attendanceRate], [0, 2, 0]);
  assert.equal(s1.unexcusedAbsences, 3);
  assert.equal(s1.limitStatus, LimitStatus.OVER_LIMIT);
  // s2: LATE and EXCUSED in the period → 100 %, no absences
  assert.deepEqual([s2.late, s2.excused, s2.attendanceRate], [1, 1, 100]);
  assert.equal(s2.limitStatus, LimitStatus.OK);
  // course: LATE / (LATE + ABSENT + ABSENT) = 33.3 %
  assert.equal(report.attendanceRate, 33.3);
  assert.equal(report.studentsOverLimit, 1);
});

test('generateReport calls getSession once per session, not once per record', async () => {
  const { service, getSessionCalls } = setupReports();
  await service.generateReport('k1', 'p1', day(1), day(10));
  assert.deepEqual(getSessionCalls.sort(), ['c1', 'c2', 'c3', 'c4']);
});

test('generateReport: unknown course → NOT_FOUND, other professor → FORBIDDEN', async () => {
  const { service } = setupReports();
  await assert.rejects(service.generateReport('kX', 'p1', day(1), day(2)), { code: DomainErrorCode.NOT_FOUND });
  await assert.rejects(service.generateReport('k1', 'p2', day(1), day(2)), { code: DomainErrorCode.FORBIDDEN });
});

test('generateReport: "from" after "to" or an invalid date → INVALID_INPUT', async () => {
  const { service } = setupReports();
  await assert.rejects(service.generateReport('k1', 'p1', day(5), day(1)), { code: DomainErrorCode.INVALID_INPUT });
  await assert.rejects(service.generateReport('k1', 'p1', new Date('x'), day(1)), { code: DomainErrorCode.INVALID_INPUT });
});

test('generateReport: no records in the period → attendanceRate is null', async () => {
  const { service } = setupReports();
  const report = await service.generateReport('k1', 'p1', day(20), day(25));
  assert.equal(report.attendanceRate, null);
  assert.equal(report.students[1].attendanceRate, null);
});

test('getStudentOverview: one CourseAttendance per course, sorted by name, only CLOSED sessions', async () => {
  const { service } = setupReports();
  const overview = await service.getStudentOverview('s1');

  assert.deepEqual(overview.map((c) => c.courseName), ['Databaza', 'Software']);
  const software = overview[1];
  assert.deepEqual(software.records.map((r) => r.id), ['r3', 'r2', 'r1']); // newest first, no OPEN c4
  assert.equal(software.unexcusedAbsences, 3);
  assert.equal(software.limitStatus, LimitStatus.OVER_LIMIT);
  assert.equal(overview[0].limitStatus, LimitStatus.OK);
});

test('getStudentOverview: a student without records gets an empty list', async () => {
  const { service } = setupReports();
  assert.deepEqual(await service.getStudentOverview('s3'), []);
});

// ---------- CsvReportExporter and exportReport (Strategy) ----------

test('CsvReportExporter: BOM, header, one row per student, quoting', async () => {
  const { service } = setupReports();
  const report = await service.generateReport('k1', 'p1', day(3), day(10));
  const file = new CsvReportExporter().export(report);
  const text = file.content.toString('utf8');

  assert.equal(file.mimeType, 'text/csv; charset=utf-8');
  assert.ok(text.startsWith('﻿Nr. i studentit,Emri,'));
  const lines = text.trimEnd().split('\r\n');
  assert.equal(lines.length, 1 + report.students.length);
  assert.equal(lines[1], '001,Arta Berisha,,,0,0,0,2,0,0,3,OVER_LIMIT');
  assert.equal(new CsvReportExporter().escape('Gashi, "Bl"'), '"Gashi, ""Bl"""');
});

test('exportReport picks the exporter by format and names the file', async () => {
  const { service } = setupReports();
  service.registerExporter(new CsvReportExporter());
  const file = await service.exportReport('k1', 'p1', day(3), day(10), 'CSV');
  assert.equal(file.fileName, 'raporti_SE101_2026-12-03_2026-12-10.csv');
  assert.ok(file.content.length > 0);
});

test('exportReport: unregistered format → INVALID_INPUT; a new format needs no change in ReportsService', async () => {
  const { service } = setupReports();
  await assert.rejects(service.exportReport('k1', 'p1', day(3), day(10), 'csv'), {
    code: DomainErrorCode.INVALID_INPUT,
  });
  service.registerExporter({
    format: () => 'txt',
    export: (r) => ({ mimeType: 'text/plain', content: Buffer.from(String(r.studentsOverLimit)) }),
  });
  const file = await service.exportReport('k1', 'p1', day(3), day(10), 'txt');
  assert.equal(file.content.toString(), '1');
});

test('registerExporter rejects null or an object without format()/export()', () => {
  const { service } = setupReports();
  assert.throws(() => service.registerExporter(null), { code: DomainErrorCode.INVALID_INPUT });
  assert.throws(() => service.registerExporter({ format: () => 'x' }), { code: DomainErrorCode.INVALID_INPUT });
});

// ---------- PdfReportExporter ----------

test('PdfReportExporter: a valid PDF file, registered and exported like CSV', async () => {
  const { service } = setupReports();
  service.registerExporter(new PdfReportExporter());
  const file = await service.exportReport('k1', 'p1', day(3), day(10), 'pdf');

  assert.equal(file.mimeType, 'application/pdf');
  assert.equal(file.fileName, 'raporti_SE101_2026-12-03_2026-12-10.pdf');
  assert.equal(file.content.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(file.content.subarray(-6).toString('latin1').includes('%%EOF'));
});

test('PdfReportExporter: many students continue on a second page', async () => {
  const students = Array.from({ length: 80 }, (_, i) => new StudentSummary({
    studentId: `s${i}`, studentNumber: String(i).padStart(3, '0'), fullName: `Studenti ${i}`,
    present: 1, late: 0, absent: 0, excused: 0,
    attendanceRate: 100, unexcusedAbsences: 0, limitStatus: LimitStatus.OK,
  }));
  const report = new AttendanceReport({
    courseId: 'k1', courseCode: 'SE101', courseName: 'Software',
    generatedAt: day(13), periodFrom: day(1), periodTo: day(10),
    attendanceRate: 100, studentsOverLimit: 0, students,
  });
  const file = await new PdfReportExporter().export(report);
  const pages = file.content.toString('latin1').match(/\/Type \/Page\b/g) ?? [];
  assert.ok(pages.length >= 2, `expected at least 2 pages, got ${pages.length}`);
});

// ---------- ReportsRoutes + ReportsController (real HTTP, real JWT, fake data) ----------

async function withReportsServer(run) {
  const { service } = setupReports();
  service.registerExporter(new CsvReportExporter());
  const app = express();
  app.use('/api/reports', ReportsRoutes.create(new ReportsController(service), new HeadcountController(null)));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}/api/reports`;
  const get = (path, user) =>
    fetch(base + path, { headers: user ? { authorization: `Bearer ${createToken(user)}` } : {} });
  try {
    await run(get);
  } finally {
    server.close();
  }
}

const professor = { id: 'p1', role: 'PROFESSOR' };
const student = { id: 's1', role: 'STUDENT' };

test('GET /courses/:id: the professor gets the report as JSON', async () => {
  await withReportsServer(async (get) => {
    const res = await get('/courses/k1?from=2026-12-03&to=2026-12-10', professor);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.courseCode, 'SE101');
    assert.equal(body.studentsOverLimit, 1);
    assert.equal(body.students.length, 2);
  });
});

test('GET /courses/:id: no login 401, a student 403, another professor 403, bad period 400', async () => {
  await withReportsServer(async (get) => {
    const path = '/courses/k1?from=2026-12-03&to=2026-12-10';
    assert.equal((await get(path)).status, 401);
    assert.equal((await get(path, student)).status, 403);
    assert.equal((await get(path, { id: 'p2', role: 'PROFESSOR' })).status, 403);
    assert.equal((await get('/courses/kX?from=2026-12-03&to=2026-12-10', professor)).status, 404);
    assert.equal((await get('/courses/k1?from=12/03/2026&to=2026-12-10', professor)).status, 400);
    assert.equal((await get('/courses/k1', professor)).status, 400);
  });
});

test('GET /courses/:id/export: a CSV download with its file name; unknown format 400', async () => {
  await withReportsServer(async (get) => {
    const res = await get('/courses/k1/export?from=2026-12-03&to=2026-12-10&format=csv', professor);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/csv/);
    assert.match(res.headers.get('content-disposition'), /attachment; filename="?raporti_SE101_2026-12-03_2026-12-10\.csv"?/);
    assert.ok((await res.text()).includes('Arta Berisha'));
    const bad = await get('/courses/k1/export?from=2026-12-03&to=2026-12-10&format=xls', professor);
    assert.equal(bad.status, 400);
  });
});

test('GET /me: the student id comes from the login, a professor gets 403', async () => {
  await withReportsServer(async (get) => {
    const res = await get('/me', student);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).map((c) => c.courseName), ['Databaza', 'Software']);
    assert.equal((await get('/me', professor)).status, 403);
  });
});

test('ReportsRepository.findCoursesTaughtBy asks for the "teaches" link, ordered by code', async () => {
  let query;
  const db = { course: { findMany: async (q) => { query = q; return []; } } };
  await new ReportsRepository(db).findCoursesTaughtBy('p1');
  assert.deepEqual(query.where, { professors: { some: { id: 'p1' } } });
  assert.deepEqual(query.orderBy, { code: 'asc' });
});

test('GET /courses: the professor gets only the courses they teach; a student 403', async () => {
  await withReportsServer(async (get) => {
    const res = await get('/courses', professor);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [{ id: 'k1', code: 'SE101', name: 'Software' }]);
    assert.deepEqual(await (await get('/courses', { id: 'p2', role: 'PROFESSOR' })).json(), []);
    assert.equal((await get('/courses', student)).status, 403);
  });
});

// ---------- XlsxReportExporter (the third Strategy, Phase 6) ----------

test('XlsxReportExporter: registered like the others; a real workbook with %, filters and coloured rows', async () => {
  const { service } = setupReports();
  service.registerExporter(new XlsxReportExporter());
  const file = await service.exportReport('k1', 'p1', day(3), day(10), 'xlsx');

  assert.equal(file.fileName, 'raporti_SE101_2026-12-03_2026-12-10.xlsx');
  assert.equal(file.mimeType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(file.content.subarray(0, 2).toString('latin1'), 'PK'); // an .xlsx is a zip

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.content);
  const sheet = workbook.getWorksheet('Raporti');
  assert.equal(sheet.getCell('A2').value, 'Lënda: SE101 - Software');
  assert.equal(sheet.getRow(8).getCell(1).value, 'Nr. i studentit');
  const arta = sheet.getRow(9);
  assert.deepEqual([arta.getCell(1).value, arta.getCell(2).value, arta.getCell(8).value], ['001', 'Arta Berisha', 2]);
  assert.equal(arta.getCell(10).value, 0); // 0 % as a number
  assert.equal(arta.getCell(10).numFmt, '0.0%');
  assert.equal(arta.getCell(12).value, 'Mbi limitin');
  assert.equal(arta.getCell(1).fill.fgColor.argb, 'FFFDE2E1'); // OVER_LIMIT row is red
  assert.equal(sheet.getRow(10).getCell(10).value, 1); // Blerim: 100 %
  assert.equal(sheet.getRow(10).getCell(1).fill, undefined); // OK row is not coloured
});

// ---------- one course, two professors: groups and visits ----------

const GROUPS = [
  { id: 'g6', name: 'G6a', direction: 'Shkenca', location: 'Dukagjini' },
  { id: 'g10', name: 'G10a', direction: null, location: 'Dukagjini' },
  { id: 'g1', name: 'G1a', direction: 'Inxhinieri', location: 'Dukagjini' },
  { id: 'g2', name: 'G2a', direction: 'Rrjete', location: 'Dukagjini' },
];
const groupOf = (id) => GROUPS.find((g) => g.id === id) ?? null;

/**
 * p1 teaches G1a, G2a and G10a together (c1, Tuesday), p2 teaches G6a (c2, Thursday). Ana (G1a) missed Tuesday
 * and followed Thursday with G6a; Cen (G6a) missed Thursday. `change` edits this before a test.
 */
function setupGroups(change = () => {}) {
  const named = (...ids) => ids.map((id) => ({ id, name: groupOf(id).name, direction: groupOf(id).direction }));
  const at = (d) => ({ date: day(d), startTime: day(d), courseId: 'k1', status: 'CLOSED' });
  const data = {
    students: [
      { id: 'ana', studentNumber: '1', firstName: 'Ana', lastName: 'A', group: groupOf('g1') },
      { id: 'dea', studentNumber: '4', firstName: 'Dea', lastName: 'B', group: groupOf('g10') },
      { id: 'cen', studentNumber: '3', firstName: 'Cen', lastName: 'C', group: groupOf('g6') },
      { id: 'ben', studentNumber: '2', firstName: 'Ben', lastName: 'D', group: groupOf('g2') },
    ],
    sessions: {
      c1: { id: 'c1', professorId: 'p1', groups: named('g1', 'g2', 'g10'), ...at(8) },
      c2: { id: 'c2', professorId: 'p2', groups: named('g6'), ...at(10) },
    },
    records: {
      anaTue: { studentId: 'ana', sessionId: 'c1', homeGroupId: 'g1', status: 'COVERED', coveredWith: { groups: ['G6a'], professor: 'Dr. Dy', date: day(10) } },
      benTue: { studentId: 'ben', sessionId: 'c1', homeGroupId: 'g2', status: 'PRESENT' },
      deaTue: { studentId: 'dea', sessionId: 'c1', homeGroupId: 'g10', status: 'ABSENT' },
      anaThu: { studentId: 'ana', sessionId: 'c2', homeGroupId: 'g1', status: 'PRESENT' },
      cenThu: { studentId: 'cen', sessionId: 'c2', homeGroupId: 'g6', status: 'ABSENT' },
    },
    notCounted: [], // ids of records that AttendanceService.getRecords() leaves out by default
    maxAbsences: 3,
    ownLimits: {}, // professor → own limit, null = none
  };
  change(data);
  const records = Object.entries(data.records).map(([id, r]) => ({ id, coveredWith: null, ...r }));
  const repository = {
    async findCourse() { return { id: 'k1', code: 'DSS301', name: 'Dizajni' }; },
    async findCoursesByIds() { return [await this.findCourse()]; },
    async findHomeGroupId(id) { return data.students.find((s) => s.id === id).group.id; },
    async findAllCoursesWithStudents() {
      return [{ ...(await this.findCourse()), professors: [], students: data.students.map(({ id, group }) => ({ id, groupId: group.id })) }];
    },
    ...overLimitNotices(),
    async teachesCourse(professorId) { return ['p1', 'p2'].includes(professorId); },
    async findActiveStudents() { return data.students; },
    async findStudents(ids) { return data.students.filter((s) => ids.includes(s.id)); },
    async findProfessors(ids) {
      return [{ id: 'p1', title: 'Prof.', firstName: 'Një', lastName: 'P' }, { id: 'p2', title: null, firstName: 'Dy', lastName: 'P' }].filter((p) => ids.includes(p.id));
    },
    async findGroups(ids) { return GROUPS.filter((g) => ids.includes(g.id)); },
  };
  const service = new ReportsService({
    repository,
    attendance: {
      async getRecords(_courseId, _from, _to, { all = false } = {}) {
        return records.filter((r) => all || !data.notCounted.includes(r.id));
      },
      async getStudentRecords(studentId) { return records.filter((r) => r.studentId === studentId); },
    },
    sessions: {
      async getSession(id) { return data.sessions[id]; },
      async getTeaching() {
        return new CourseTeaching({
          professorIds: ['p1', 'p2'],
          lessons: [{ professorId: 'p1', groupIds: ['g1', 'g2', 'g10'] }, { professorId: 'p2', groupIds: ['g6'] }],
          sessions: [],
          maxAbsences: data.maxAbsences,
          ownLimits: data.ownLimits,
        });
      },
    },
    now: () => day(13),
  });
  return { service, repository };
}
const reportOf = (service, professorId) => service.generateReport('k1', professorId, day(7), day(13));
/** The session list, taken from what an exporter gets. */
async function sessionListOf(service, professorId) {
  let list;
  service.registerExporter({ format: () => 'x', export: (report) => { list = report.sessionList; return { mimeType: '', content: Buffer.alloc(0) }; } });
  await service.exportReport('k1', professorId, day(7), day(13), 'x');
  return list.map((r) => [r.date.getUTCDate(), r.fullName, r.group, r.followedWith, r.professor, r.status]);
}

test('two groups of different directions in one lesson: the own students sorted by group, and no guests', async () => {
  const report = await reportOf(setupGroups().service, 'p1');
  assert.deepEqual(report.students.map((s) => [s.fullName, s.group.name, s.group.direction]), [
    ['Ana A', 'G1a', 'Inxhinieri'],
    ['Ben D', 'G2a', 'Rrjete'],
    ['Dea B', 'G10a', null], // after G2a, not after G1a
  ]);
  assert.deepEqual(report.groups.map((g) => [g.name, g.students, g.attendanceRate]), [['G1a', 1, 100], ['G2a', 1, 100], ['G10a', 1, 0]]);
  assert.deepEqual(report.guests, []);
});

test('a visit counts for the student in the report of their own professor', async () => {
  const report = await reportOf(setupGroups().service, 'p1');
  const [ana] = report.students;
  assert.deepEqual([ana.present, ana.visits, ana.absent, ana.attendanceRate], [1, 1, 0, 100]);
  assert.equal(report.attendanceRate, 66.7); // Ana and Ben of three
});

test('in the report of the other professor the visitor is a guest and changes no number', async () => {
  const report = await reportOf(setupGroups().service, 'p2');
  assert.deepEqual(report.students.map((s) => s.fullName), ['Cen C']);
  assert.deepEqual([report.attendanceRate, report.groups[0].attendanceRate], [0, 0]); // Cen was absent; Ana does not help
  assert.deepEqual(report.guests, [{
    studentId: 'ana', studentNumber: '1', fullName: 'Ana A', group: groupOf('g1'), professors: ['Prof. Një P'],
    visits: [{ date: day(10), status: 'PRESENT' }],
  }]);
});

test('the session list shows a visit to both professors', async () => {
  const { service } = setupGroups();
  assert.deepEqual(await sessionListOf(service, 'p1'), [
    [8, 'Ana A', 'G1a', 'G6a', 'Prof. Një P', 'COVERED'],
    [8, 'Ben D', 'G2a', 'G2a', 'Prof. Një P', 'PRESENT'],
    [8, 'Dea B', 'G10a', '', 'Prof. Një P', 'ABSENT'],
    [10, 'Ana A', 'G1a', 'G6a', 'Dy P', 'PRESENT'],
  ]);
  assert.deepEqual(await sessionListOf(service, 'p2'), [
    [10, 'Ana A', 'G1a', 'G6a', 'Dy P', 'PRESENT'],
    [10, 'Cen C', 'G6a', '', 'Dy P', 'ABSENT'],
  ]);
});

test('a lecture followed twice counts once, and the visit is still listed', async () => {
  const { service } = setupGroups(({ records, notCounted }) => {
    Object.assign(records.anaTue, { status: 'PRESENT', coveredWith: null });
    notCounted.push('anaThu');
  });
  const [ana] = (await reportOf(service, 'p1')).students;
  assert.deepEqual([ana.present, ana.visits], [1, 0]);
  assert.equal((await reportOf(service, 'p2')).guests.length, 1);
  assert.equal((await sessionListOf(service, 'p1')).filter(([, name]) => name === 'Ana A').length, 2);
});

test('a rejected visit is no guest and not in the list', async () => {
  const { service } = setupGroups(({ records, notCounted }) => {
    Object.assign(records.anaTue, { status: 'ABSENT', coveredWith: null });
    records.anaThu.status = 'ABSENT';
    notCounted.push('anaThu');
  });
  assert.deepEqual((await reportOf(service, 'p2')).guests, []);
  assert.deepEqual((await sessionListOf(service, 'p2')).map(([, name]) => name), ['Cen C']);
  assert.equal((await reportOf(service, 'p1')).students[0].absent, 1);
});

test('a student who changed group: the row follows them, the old group keeps its percentage', async () => {
  const { service } = setupGroups(({ students }) => { students.find((s) => s.id === 'ben').group = groupOf('g6'); });
  const old = await reportOf(service, 'p1');
  assert.deepEqual(old.students.map((s) => s.fullName), ['Ana A', 'Dea B']);
  assert.equal(old.attendanceRate, 66.7); // Ben was there as a student of G2a
  const now = await reportOf(service, 'p2');
  assert.deepEqual(now.students.map((s) => [s.fullName, s.present]), [['Cen C', 0], ['Ben D', 1]]);
  assert.equal(now.attendanceRate, 0);
});

test('trends: a visit counts for the student, but the session of the other professor does not', async () => {
  const trends = await setupGroups().service.getCourseTrends('k1', 'p1');
  assert.deepEqual(trends.weeks.map((w) => [w.sessions, w.present, w.absent, w.attendanceRate]), [[1, 2, 1, 66.7]]);
  assert.deepEqual(trends.heatmap.map((c) => [c.weekday, c.sessions, c.attendanceRate]), [[1, 1, 50]]);
});

test('students at risk: only those of the professor\'s groups', async () => {
  const { service } = setupGroups((data) => { data.maxAbsences = 2; });
  const names = async (id) => (await service.getAtRiskStudents('k1', id)).students.map((s) => s.fullName);
  assert.deepEqual([await names('p1'), await names('p2')], [['Dea B'], ['Cen C']]);
});

test('over the limit: the professor of the student\'s group is told, not every professor of the course', async () => {
  const { warner, sent } = setupWarner(() => setupGroups((data) => {
    data.maxAbsences = 1;
    data.records.cenOld = { studentId: 'cen', sessionId: 'c0', homeGroupId: 'g6', status: 'ABSENT' };
    data.sessions.c0 = { ...data.sessions.c2, id: 'c0', date: day(3), startTime: day(3) };
  }));
  await warner.onAbsencesRecorded({ sessionId: 'c2', courseId: 'k1', studentIds: ['cen'] });
  assert.deepEqual(sent.map((n) => n.userIds), [['cen'], ['p2']]);
  assert.match(sent[1].body, /Cen C \(3, G6a\) ka 2 mungesa/);
});

test('XlsxReportExporter: the group columns, the percentages per group and the sheet with one row per session', async () => {
  const { service } = setupGroups();
  service.registerExporter(new XlsxReportExporter());
  const file = await service.exportReport('k1', 'p1', day(7), day(13), 'xlsx');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.content);
  const totals = workbook.getWorksheet('Raporti');
  assert.equal(totals.getCell('C6').value, 'G1a 100%, G2a 100%, G10a 0%');
  assert.deepEqual(totals.getRow(9).values.slice(1, 8), ['1', 'Ana A', 'G1a', 'Inxhinieri', 1, 0, 1]);
  const list = workbook.getWorksheet('Sipas seancave');
  assert.equal(list.rowCount, 5);
  assert.deepEqual(list.getRow(1).values.slice(1), [
    'Data', 'Ora', 'Lënda', 'Nr. i studentit', 'Studenti', 'Grupi i studentit', 'E ndoqi me grupin', 'Profesori', 'Statusi',
  ]);
  const [date, , ...rest] = list.getRow(2).values.slice(1);
  assert.deepEqual(date, day(8));
  assert.deepEqual(rest, ['DSS301 Dizajni', '1', 'Ana A', 'G1a', 'G6a', 'Prof. Një P', 'Me grup tjetër']);
});

test('GET /courses/:id does not carry the long session list', async () => {
  const report = await reportOf(setupGroups().service, 'p1');
  assert.equal('sessionList' in JSON.parse(JSON.stringify(report)), false);
});

// ---------- trends, at-risk, university overview (Phase 6) ----------

test('getCourseTrends: weekly rate (weeks start on Monday) and a weekday × hour heatmap', async () => {
  const { service } = setupReports();
  const trends = await service.getCourseTrends('k1', 'p1');

  // closed k1: c1 Tue 1.12 and c2 Sat 5.12 (week of Mon 30.11), c3 Tue 8.12 (week of 7.12); c4 is OPEN
  assert.deepEqual(
    trends.weeks.map((w) => [w.weekStart, w.sessions, w.attendanceRate]),
    [['2026-11-30', 2, 50], ['2026-12-07', 1, 0]],
  );
  assert.deepEqual([trends.weeks[1].absent, trends.weeks[1].excused], [1, 1]);
  const hour = day(1).getHours(); // startTime is read in server time
  assert.deepEqual(
    trends.heatmap.map((c) => [c.weekday, c.hour, c.sessions, c.attendanceRate]),
    [[1, hour, 2, 33.3], [5, hour, 1, 50]],
  );
  assert.equal(trends.attendanceRate, 40); // P + L = 2 of 5 counted (EXCUSED left out)
  assert.throws(() => { trends.weeks[0].sessions = 9; }, TypeError);
  await assert.rejects(service.getCourseTrends('k1', 'p2'), { code: DomainErrorCode.FORBIDDEN });
  await assert.rejects(service.getCourseTrends('kX', 'p1'), { code: DomainErrorCode.NOT_FOUND });
});

test('getAtRiskStudents: only WARNING/OVER_LIMIT, over the limit first, then most absences, then name', async () => {
  const { service, repository } = setupReports();
  const result = await service.getAtRiskStudents('k1', 'p1');
  assert.equal(result.maxAbsences, 2);
  assert.deepEqual(result.students.map((s) => [s.fullName, s.unexcusedAbsences, s.remaining, s.limitStatus]), [
    ['Arta Berisha', 3, -1, LimitStatus.OVER_LIMIT],
  ]);

  // With a limit of 4, Arta (3) is WARNING; with 1, Blerim (0 absences) is still OK.
  repository.maxAbsences = 1;
  const strict = await service.getAtRiskStudents('k1', 'p1');
  assert.deepEqual(strict.students.map((s) => [s.studentId, s.limitStatus]), [
    ['s1', LimitStatus.OVER_LIMIT],
  ]);
  repository.maxAbsences = 4;
  assert.deepEqual((await service.getAtRiskStudents('k1', 'p1')).students.map((s) => s.limitStatus), [LimitStatus.WARNING]);
  await assert.rejects(service.getAtRiskStudents('k1', 'p2'), { code: DomainErrorCode.FORBIDDEN });
});

test('getLimitStandings: only the asked students with an ACTIVE enrollment', async () => {
  const { service } = setupReports();
  const { course, students } = await service.getLimitStandings('k1', ['s1', 'sX']);
  assert.equal(course.code, 'SE101');
  assert.deepEqual(students.map((s) => [s.studentId, s.unexcusedAbsences]), [['s1', 3]]);
  await assert.rejects(service.getLimitStandings('kX', ['s1']), { code: DomainErrorCode.NOT_FOUND });
});

test('getUniversityOverview: one row per course, CLOSED sessions only, and the overall rate', async () => {
  const { service, now } = setupReports();
  const overview = await service.getUniversityOverview();
  assert.equal(overview.generatedAt, now);
  assert.deepEqual(
    overview.courses.map((c) => [c.courseCode, c.students, c.closedSessions, c.attendanceRate, c.studentsWarning, c.studentsOverLimit]),
    [
      ['DB201', 1, 1, 100, 0, 0],
      ['SE101', 2, 3, 40, 0, 1],
    ],
  );
  assert.deepEqual(overview.courses[1].professors, ['Prof Dr']);
  assert.equal(overview.attendanceRate, 50); // 3 of 6 counted records in all courses
});

// ---------- AbsenceLimitWarner (Observer of attendance, Phase 6) ----------

function setupWarner(setup = setupReports) {
  const { service, repository } = setup();
  const sent = [];
  const notifications = { async notify(userIds, message) { sent.push({ userIds, ...message }); return userIds.length; } };
  const warner = new AbsenceLimitWarner({ reports: service, notifications });
  return { warner, sent, repository };
}

test('AbsenceLimitWarner: a student who just crossed the limit is told, and so are the professors', async () => {
  const { warner, sent } = setupWarner();
  // s1 has 3 unexcused absences with a limit of 2 → first time over; s2 is OK → nothing
  await warner.onAbsencesRecorded({ sessionId: 'c3', courseId: 'k1', studentIds: ['s1', 's2'] });
  assert.deepEqual(sent.map((n) => [n.userIds, n.type, n.link]), [
    [['s1'], 'ABSENCE_LIMIT', 'attendance'],
    [['p1', 'p9'], 'ABSENCE_LIMIT', 'reports'],
  ]);
  assert.equal(sent[0].title, 'Keni kaluar limitin e mungesave');
  assert.match(sent[0].body, /SE101 Software: keni 3 mungesa të paarsyetuara, limiti është 2/);
  assert.match(sent[1].body, /Arta Berisha \(001\) ka 3 mungesa/);
});

test('AbsenceLimitWarner: further absences over the limit only warn the student', async () => {
  const { warner, sent } = setupWarner();
  await warner.onAbsencesRecorded({ sessionId: 'c3', courseId: 'k1', studentIds: ['s1'] });
  await warner.onAbsencesRecorded({ sessionId: 'c4', courseId: 'k1', studentIds: ['s1'] });
  assert.deepEqual(sent.map((n) => n.userIds), [['s1'], ['p1', 'p9'], ['s1']]);
});

test('AbsenceLimitWarner: a limit lowered far below the absences: the professors are told once, at the next one', async () => {
  const { warner, sent, repository } = setupWarner();
  const absence = () => warner.onAbsencesRecorded({ sessionId: 'c3', courseId: 'k1', studentIds: ['s1'] });
  const toProfessors = () => sent.filter((n) => n.userIds.includes('p1')).length;
  repository.maxAbsences = 9; // m = 3 → OK
  await absence();
  assert.equal(sent.length, 0);
  repository.maxAbsences = 1; // m = 3 = limit + 2, so "limit + 1" was skipped
  await absence();
  await absence();
  assert.equal(toProfessors(), 1);
  // Under a higher limit and over it again: that is news once more.
  repository.maxAbsences = 3;
  await absence();
  repository.maxAbsences = 2;
  await absence();
  assert.equal(toProfessors(), 2);
});

test('two professors share a course, one has no limit: only the students of the other one are warned', async () => {
  const setup = () => setupGroups((data) => {
    data.maxAbsences = 0; // Dea (p1) and Cen (p2) have one absence each
    data.ownLimits = { p2: null };
  });
  const { warner, sent } = setupWarner(setup);
  await warner.onAbsencesRecorded({ sessionId: 'c1', courseId: 'k1', studentIds: ['dea', 'cen'] });
  assert.deepEqual(sent.map((n) => n.userIds), [['dea'], ['p1']]);

  const { service } = setup();
  const statuses = async (professorId) => (await reportOf(service, professorId)).students.map((s) => [s.fullName, s.absent, s.limitStatus]);
  assert.deepEqual(await statuses('p2'), [['Cen C', 1, LimitStatus.OK]]); // still recorded and shown
  assert.deepEqual((await statuses('p1')).filter(([, absent]) => absent > 0), [['Dea B', 1, LimitStatus.OVER_LIMIT]]);
  assert.equal((await reportOf(service, 'p2')).studentsOverLimit, 0);

  const atRisk = await service.getAtRiskStudents('k1', 'p2');
  assert.deepEqual([atRisk.maxAbsences, atRisk.students], [null, []]);
  assert.deepEqual((await service.getAtRiskStudents('k1', 'p1')).students.map((s) => [s.studentId, s.maxAbsences]), [['dea', 0]]);

  const mine = async (id) => (await service.getStudentOverview(id)).map((c) => [c.unexcusedAbsences, c.maxAbsences, c.limitStatus]);
  assert.deepEqual(await mine('cen'), [[1, null, LimitStatus.OK]]);
  assert.deepEqual(await mine('dea'), [[1, 0, LimitStatus.OVER_LIMIT]]);
  assert.equal((await service.getUniversityOverview()).courses[0].studentsOverLimit, 1);
});

test('each professor has an own limit: the number in the warning is the one of the student\'s professor', async () => {
  const { warner, sent } = setupWarner(() => setupGroups((data) => { data.ownLimits = { p1: 0, p2: 1 }; }));
  await warner.onAbsencesRecorded({ sessionId: 'c1', courseId: 'k1', studentIds: ['dea', 'cen'] });
  const to = (id) => sent.find((n) => n.userIds.includes(id))?.body ?? null;
  assert.match(to('dea'), /limiti është 0/);
  assert.match(to('p1'), /\(limiti 0\)/);
  assert.match(to('cen'), /keni arritur limitin \(1 mungesa/);
  assert.equal(to('p2'), null);
});

test('AbsenceLimitWarner: WARNING says how many absences are left, or that the limit is reached', async () => {
  const { warner, sent, repository } = setupWarner();
  repository.maxAbsences = 4; // m = 3 → 1 left
  await warner.onAbsencesRecorded({ sessionId: 'c3', courseId: 'k1', studentIds: ['s1'] });
  repository.maxAbsences = 3; // m = 3 → at the limit
  await warner.onAbsencesRecorded({ sessionId: 'c3', courseId: 'k1', studentIds: ['s1'] });
  repository.maxAbsences = 9; // m = 3 → OK, nothing
  await warner.onAbsencesRecorded({ sessionId: 'c3', courseId: 'k1', studentIds: ['s1'] });

  assert.deepEqual(sent.map((n) => n.title), ['Jeni afër limitit të mungesave', 'Jeni afër limitit të mungesave']);
  assert.match(sent[0].body, /keni 3 mungesa të paarsyetuara nga 4 të lejuara\. Ju mbetet edhe 1 mungesë\./);
  assert.match(sent[1].body, /keni arritur limitin \(3 mungesa të paarsyetuara\)/);
});

// ---------- HTTP: trends, at-risk, university ----------

test('GET /courses/:id/trends and /at-risk: the professor 200, a student 403, another professor 403', async () => {
  await withReportsServer(async (get) => {
    const trends = await get('/courses/k1/trends', professor);
    assert.equal(trends.status, 200);
    assert.equal((await trends.json()).weeks.length, 2);
    const risk = await get('/courses/k1/at-risk', professor);
    assert.deepEqual((await risk.json()).students.map((s) => s.studentId), ['s1']);
    assert.equal((await get('/courses/k1/trends', student)).status, 403);
    assert.equal((await get('/courses/k1/at-risk', { id: 'p2', role: 'PROFESSOR' })).status, 403);
  });
});

test('GET /university: only the admin', async () => {
  await withReportsServer(async (get) => {
    const res = await get('/university', { id: 'a1', role: 'ADMIN' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).courses.length, 2);
    assert.equal((await get('/university', professor)).status, 403);
    assert.equal((await get('/university')).status, 401);
  });
});

test('ReportsRepository.findAllCoursesWithStudents: ACTIVE students only, names joined', async () => {
  let query;
  const db = {
    course: {
      findMany: async (q) => {
        query = q;
        return [{ id: 'k1', code: 'SE101', name: 'S', professors: [{ firstName: 'A', lastName: 'B' }], enrollments: [{ studentId: 's1', student: { homeGroupId: 'g1' } }] }];
      },
    },
  };
  assert.deepEqual(await new ReportsRepository(db).findAllCoursesWithStudents(), [
    { id: 'k1', code: 'SE101', name: 'S', professors: ['A B'], students: [{ id: 's1', groupId: 'g1' }] },
  ]);
  assert.deepEqual(query.select.enrollments.where, { status: 'ACTIVE' });
});
