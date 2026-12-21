import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { describe, test } from 'node:test';
import { Justification } from '../src/business/justifications/Justification.js';
import { JustificationDocument } from '../src/business/justifications/JustificationDocument.js';
import { JustificationsService } from '../src/business/justifications/JustificationsService.js';
import { NotificationObserver } from '../src/business/justifications/NotificationObserver.js';

// The absence: session on 10.12.2026 (a @db.Date value is UTC midnight), deadline 7 days.
const SESSION_DATE = new Date('2026-12-10T00:00:00Z');
const localDay = (day, hour = 12) => new Date(2026, 11, day, hour, 0, 0);

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

const REASON = 'Isha i sëmurë, kam raport mjekësor.';
const PROFESSOR = { id: 'p1', role: 'PROFESSOR', ip: '10.0.0.1' };

class FakeRepository {
  rows = [];
  courses = new Map([['k1', { id: 'k1', code: 'DEV101', name: 'Lënda', justificationDeadlineDays: 7 }]]);
  teachers = new Map([['k1', ['p1']]]);

  async create(data) {
    if (this.rows.some((r) => r.recordId === data.recordId)) return null;
    const row = {
      id: `j${this.rows.length + 1}`,
      status: 'PENDING',
      submittedAt: new Date(),
      reviewedAt: null,
      reviewerId: null,
      reviewComment: null,
      student: { firstName: 'Arta', lastName: 'K', studentNumber: '1' },
      course: { code: 'DEV101', name: 'Lënda' },
      ...data,
    };
    this.rows.push(row);
    return { ...row, documentData: undefined };
  }
  async findById(id) { return this.rows.find((r) => r.id === id) ?? null; }
  async findDocument(id) { return this.rows.find((r) => r.id === id) ?? null; }
  async findByStudent(studentId) { return this.rows.filter((r) => r.studentId === studentId); }
  async findForCourses(courseIds, statuses) {
    return this.rows.filter((r) => courseIds.includes(r.courseId) && statuses.includes(r.status));
  }
  async decideIf(id, from, data) {
    const row = this.rows.find((r) => r.id === id && r.status === from);
    if (row) Object.assign(row, data);
    return Boolean(row);
  }
  async findCourse(id) { return this.courses.get(id); }
  async findCourses(ids) { return ids.map((id) => this.courses.get(id)); }
  async teachesCourse(professorId, courseId) { return (this.teachers.get(courseId) ?? []).includes(professorId); }
  async findTaughtCourseIds(professorId) {
    return [...this.teachers].filter(([, ids]) => ids.includes(professorId)).map(([id]) => id);
  }
  async findCourseProfessorIds(courseId) { return this.teachers.get(courseId) ?? []; }
}

class FakeAttendance {
  records = new Map([
    ['r1', { id: 'r1', studentId: 's1', sessionId: 'c1', status: 'ABSENT' }],
    ['r2', { id: 'r2', studentId: 's1', sessionId: 'c1', status: 'PRESENT' }],
    ['r3', { id: 'r3', studentId: 's2', sessionId: 'c1', status: 'ABSENT' }],
  ]);
  failExcuse = false;
  async getRecord(id) {
    const record = this.records.get(id);
    if (!record) throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
    return record;
  }
  async getStudentRecords(studentId) { return [...this.records.values()].filter((r) => r.studentId === studentId); }
  async markExcused(id) {
    if (this.failExcuse) throw Object.assign(new Error('changed'), { name: 'InvalidStateError' });
    this.records.get(id).status = 'EXCUSED';
  }
}

class RecordingObserver {
  events = [];
  onSubmitted(j) { this.events.push(['submitted', j.status]); }
  onDecided(j) { this.events.push(['decided', j.status]); }
}

function setup({ now = localDay(12) } = {}) {
  const repository = new FakeRepository();
  const attendance = new FakeAttendance();
  const sessions = {
    async getSession(id) {
      return { id, courseId: 'k1', date: SESSION_DATE, startTime: new Date(2026, 11, 10, 10, 0) };
    },
  };
  const audit = { entries: [], async record(e) { this.entries.push(e); } };
  const service = new JustificationsService({ repository, attendance, sessions, audit, now: () => now });
  const observer = new RecordingObserver();
  service.addObserver(observer);
  return { service, repository, attendance, audit, observer };
}

const submit = (service, recordId = 'r1', upload = null, studentId = 's1') =>
  service.submit(studentId, { recordId, reason: REASON }, upload);

// ---------- document type ----------

describe('JustificationDocument', () => {
  test('PDF, PNG and JPG are recognised by their content and get the right extension', () => {
    assert.deepEqual(
      [
        JustificationDocument.fromUpload({ name: 'raporti.pdf', data: PDF }),
        JustificationDocument.fromUpload({ name: 'foto.jpeg', data: PNG }),
        JustificationDocument.fromUpload({ name: 'C:\\Users\\a\\skan', data: JPG }),
      ].map((d) => [d.type, d.name]),
      [
        ['application/pdf', 'raporti.pdf'],
        ['image/png', 'foto.png'],
        ['image/jpeg', 'skan.jpg'],
      ],
    );
  });

  test('a renamed HTML file, an empty file and a file over 5 MB are refused', () => {
    assert.throws(() => JustificationDocument.fromUpload({ name: 'raport.pdf', data: HTML }), { name: 'InvalidInputError' });
    assert.throws(() => JustificationDocument.fromUpload({ name: 'a.pdf', data: Buffer.alloc(0) }), { name: 'InvalidInputError' });
    const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
    assert.throws(() => JustificationDocument.fromUpload({ name: 'a.pdf', data: big }), /5 MB/);
  });

  test('the file name is cleaned (no path, no odd characters)', () => {
    const doc = JustificationDocument.fromUpload({ name: '../../"<raport*>" ë.pdf', data: PDF });
    assert.equal(doc.name, 'raport ë.pdf');
  });
});

// ---------- deadline ----------

describe('deadline', () => {
  test('the deadline is the end of the day N days after the session', () => {
    assert.deepEqual(Justification.deadline(SESSION_DATE, 7), new Date(2026, 11, 18, 0, 0, 0));
  });

  test('accepted on the last day, refused the day after', async () => {
    await submit(setup({ now: localDay(17, 23) }).service);
    await assert.rejects(submit(setup({ now: localDay(18, 0) }).service), { name: 'InvalidStateError', message: /Afati/ });
  });
});

// ---------- submit ----------

describe('submit', () => {
  test('creates a PENDING justification with the copied ids and document, audited, observers told', async () => {
    const { service, repository, audit, observer } = setup();
    const j = await submit(service, 'r1', { name: 'raport.pdf', data: PDF });
    assert.equal(j.status, 'PENDING');
    assert.equal(j.hasDocument, true);
    assert.deepEqual([j.studentId, j.courseId, j.sessionId], ['s1', 'k1', 'c1']);
    assert.equal(repository.rows[0].documentType, 'application/pdf');
    assert.equal(audit.entries[0].action, 'justification.submit');
    assert.deepEqual(observer.events, [['submitted', 'PENDING']]);
    assert.equal(JSON.stringify(j).includes('documentData'), false);
  });

  test('only the student\'s own ABSENT record, only once, with a real reason', async () => {
    const { service, observer } = setup();
    await assert.rejects(submit(service, 'r3'), { name: 'NotFoundError' }); // another student's
    await assert.rejects(submit(service, 'missing'), { name: 'NotFoundError' });
    await assert.rejects(submit(service, 'r2'), { name: 'InvalidStateError' }); // PRESENT
    await assert.rejects(service.submit('s1', { recordId: 'r1', reason: 'sëmurë' }), { name: 'InvalidInputError' });
    await submit(service);
    await assert.rejects(submit(service), { name: 'InvalidStateError', message: /tashmë/ });
    assert.equal(observer.events.length, 1);
  });

  test('a bad document refuses the whole submission (nothing stored)', async () => {
    const { service, repository } = setup();
    await assert.rejects(submit(service, 'r1', { name: 'x.pdf', data: HTML }), { name: 'InvalidInputError' });
    assert.equal(repository.rows.length, 0);
  });
});

// ---------- decisions (State) ----------

describe('approve / reject', () => {
  test('approve: APPROVED, the record becomes EXCUSED, audited, observer told', async () => {
    const { service, attendance, audit, observer } = setup();
    const j = await submit(service);
    const approved = await service.approve(j.id, PROFESSOR, '');
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.reviewerId, 'p1');
    assert.equal(approved.reviewComment, null);
    assert.equal(attendance.records.get('r1').status, 'EXCUSED');
    assert.equal(audit.entries.at(-1).action, 'justification.approve');
    assert.deepEqual(observer.events.at(-1), ['decided', 'APPROVED']);
  });

  test('reject needs a comment and leaves the absence', async () => {
    const { service, attendance } = setup();
    const j = await submit(service);
    await assert.rejects(service.reject(j.id, PROFESSOR, ' '), { name: 'InvalidInputError' });
    const rejected = await service.reject(j.id, PROFESSOR, 'Raporti nuk mbulon këtë datë.');
    assert.equal(rejected.status, 'REJECTED');
    assert.equal(rejected.reviewComment, 'Raporti nuk mbulon këtë datë.');
    assert.equal(attendance.records.get('r1').status, 'ABSENT');
  });

  test('a decided justification cannot be decided again (State)', async () => {
    const { service } = setup();
    const j = await submit(service);
    await service.reject(j.id, PROFESSOR, 'Jo e vlefshme');
    await assert.rejects(service.approve(j.id, PROFESSOR), { name: 'InvalidStateError' });
    await assert.rejects(service.reject(j.id, PROFESSOR, 'përsëri'), { name: 'InvalidStateError' });
  });

  test('state objects: only Pending moves', () => {
    const make = (status) => new Justification({ id: 'j', recordId: 'r', studentId: 's', courseId: 'k', sessionId: 'c', reason: REASON, status, submittedAt: new Date() });
    assert.equal(make('PENDING').state.approve(), 'APPROVED');
    assert.equal(make('PENDING').state.reject(), 'REJECTED');
    assert.equal(make('PENDING').state.isFinal(), false);
    for (const status of ['APPROVED', 'REJECTED']) {
      assert.equal(make(status).state.isFinal(), true);
      assert.throws(() => make(status).state.approve(), { name: 'InvalidStateError' });
    }
    assert.throws(() => make('UNKNOWN'), RangeError);
  });

  test('only a professor of the course decides', async () => {
    const { service } = setup();
    const j = await submit(service);
    await assert.rejects(service.approve(j.id, { id: 'p2', role: 'PROFESSOR' }), { name: 'ForbiddenError' });
    await assert.rejects(service.approve('missing', PROFESSOR), { name: 'NotFoundError' });
  });

  test('approve is refused if the professor changed the absence meanwhile', async () => {
    const { service, attendance } = setup();
    const j = await submit(service);
    attendance.records.get('r1').status = 'PRESENT';
    await assert.rejects(service.approve(j.id, PROFESSOR), { name: 'InvalidStateError' });
  });

  test('if excusing fails, the justification goes back to PENDING', async () => {
    const { service, attendance, repository, observer } = setup();
    const j = await submit(service);
    attendance.failExcuse = true;
    await assert.rejects(service.approve(j.id, PROFESSOR), { name: 'InvalidStateError' });
    assert.equal(repository.rows[0].status, 'PENDING');
    assert.equal(repository.rows[0].reviewerId, null);
    assert.deepEqual(observer.events, [['submitted', 'PENDING']]);
  });

  test('a failing observer never undoes the decision', async (t) => {
    const { service } = setup();
    t.mock.method(globalThis.console, 'error', () => {});
    service.addObserver({ onSubmitted() {}, onDecided() { throw new Error('mail down'); } });
    const j = await submit(service);
    assert.equal((await service.approve(j.id, PROFESSOR)).status, 'APPROVED');
  });
});

// ---------- lists and documents ----------

describe('lists and documents', () => {
  test('student: absences with deadline and whether they can still be justified', async () => {
    const { service } = setup();
    let [absence] = await service.getMyAbsences('s1');
    assert.equal(absence.recordId, 'r1');
    assert.equal(absence.canJustify, true);
    await submit(service);
    [absence] = await service.getMyAbsences('s1');
    assert.equal(absence.canJustify, false);
    assert.equal(absence.justification.status, 'PENDING');

    const late = setup({ now: localDay(20) });
    assert.equal((await late.service.getMyAbsences('s1'))[0].canJustify, false);
  });

  test('professor: pending of own courses, decided separately; nothing for another professor', async () => {
    const { service } = setup();
    const j = await submit(service);
    assert.deepEqual((await service.getForProfessor('p1')).map((x) => x.id), [j.id]);
    assert.deepEqual(await service.getForProfessor('p2'), []);
    await service.approve(j.id, PROFESSOR);
    assert.deepEqual(await service.getForProfessor('p1'), []);
    assert.equal((await service.getForProfessor('p1', { status: 'DECIDED' }))[0].session.date, SESSION_DATE);
  });

  test('document: the student who sent it and the course professor only', async () => {
    const { service } = setup();
    const j = await submit(service, 'r1', { name: 'raport.pdf', data: PDF });
    assert.equal((await service.getDocument(j.id, { id: 's1', role: 'STUDENT' })).type, 'application/pdf');
    assert.equal((await service.getDocument(j.id, PROFESSOR)).name, 'raport.pdf');
    await assert.rejects(service.getDocument(j.id, { id: 's2', role: 'STUDENT' }), { name: 'ForbiddenError' });
    await assert.rejects(service.getDocument(j.id, { id: 'p2', role: 'PROFESSOR' }), { name: 'ForbiddenError' });
    await assert.rejects(service.getDocument(j.id, { id: 'a1', role: 'ADMIN' }), { name: 'ForbiddenError' });
  });
});

// ---------- NotificationObserver ----------

describe('NotificationObserver', () => {
  test('submitted → the course professors; decided → the student, with the comment', async () => {
    const sent = [];
    const notifications = { async notify(userIds, message) { sent.push({ userIds, ...message }); } };
    const observer = new NotificationObserver(notifications, new FakeRepository());
    const { service } = setup();
    service.addObserver(observer);
    const j = await submit(service);
    await service.reject(j.id, PROFESSOR, 'Pa raport');
    assert.deepEqual(sent.map((m) => [m.type, m.userIds]), [
      ['JUSTIFICATION_SUBMITTED', ['p1']],
      ['JUSTIFICATION_REJECTED', ['s1']],
    ]);
    assert.match(sent[0].body, /Arta K arsyetoi mungesën e 10\.12\.2026/);
    assert.match(sent[1].body, /Komenti: Pa raport/);
    assert.equal(sent[1].link, 'justifications');
  });
});
