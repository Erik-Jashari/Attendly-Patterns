/* global fetch */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { proximityPayload, scanPayload } from '@attendly/shared';
import express from 'express';
import { ClassmateLinks } from '../src/business/attendance/ClassmateLinks.js';
import { ProximityEvidence } from '../src/business/attendance/ProximityEvidence.js';
import { ProximityService } from '../src/business/attendance/ProximityService.js';
import { RoomCodeStore } from '../src/business/attendance/RoomCodeStore.js';
import { ScanChallengeStore } from '../src/business/attendance/ScanChallengeStore.js';
import { ForbiddenError } from '../src/common/errors/domain-errors.js';
import { errorHandler } from '../src/common/http/error-handler.js';
import { ProximityController } from '../src/presentation/attendance/ProximityController.js';
import { ProximityRoutes } from '../src/presentation/attendance/ProximityRoutes.js';

const START = Date.parse('2026-12-10T09:00:00Z');

function newPhone() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return {
    publicKey: spki.toString('base64url'),
    hash: createHash('sha256').update(spki).digest('hex'),
    sign: (text) => sign('sha256', Buffer.from(text), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
  };
}

function setup({ bluetoothLaptop = true, bluetoothPeers = true, secondCheck = false } = {}) {
  const clock = { now: new Date(START) };
  const now = () => clock.now;
  const session = (id, professorId) => ({
    id, professorId, status: 'OPEN', security: { bluetoothLaptop, bluetoothPeers }, isSecondCheckRunning: () => secondCheck,
  });
  const all = { c1: session('c1', 'p1'), c2: session('c2', 'p2') };
  const sessions = {
    async getSession(id) { return all[id]; },
    async getOwnSession(id, professorId) {
      if (all[id].professorId !== professorId) throw new ForbiddenError('no');
      return all[id];
    },
  };
  const phone = newPhone();
  const record = {
    id: 'r1', sessionId: 'c1', studentId: 's1', status: 'PRESENT', method: 'QR', scannedAt: new Date(START),
    reviewStatus: null, riskScore: 10, riskReasons: ['NEW_DEVICE'],
  };
  const repository = {
    records: [record],
    async findDeviceByStudent(id) { return id === 's1' ? { studentId: 's1', deviceHash: phone.hash } : null; },
    async findBySessionAndStudent(sessionId, studentId) {
      return this.records.find((r) => r.sessionId === sessionId && r.studentId === studentId) ?? null;
    },
    async findBySession(sessionId) { return this.records.filter((r) => r.sessionId === sessionId); },
    async addRiskForReview(id, reason, points) {
      const found = this.records.find((r) => r.id === id);
      if (!['PENDING', null].includes(found.reviewStatus) || found.riskReasons.includes(reason)) return false;
      found.reviewStatus = 'PENDING';
      found.riskScore += points;
      found.riskReasons.push(reason);
      return true;
    },
  };
  const published = [];
  const events = { publish: (topic, type, data) => published.push({ topic, type, data }) };
  const challenges = new ScanChallengeStore(30_000, now);
  const roomCodes = new RoomCodeStore(now);
  const service = new ProximityService({ repository, sessions, challenges, roomCodes, events, now });
  const wait = (ms) => { clock.now = new Date(clock.now.getTime() + ms); };
  return { service, repository, record, phone, all, challenges, roomCodes, published, wait };
}

const heard = (code, ...levels) => levels.map((rssi) => ({ code, rssi }));

/** A signed report of student s1 for session c1. `sent` overrides what arrives at the server. */
function send({ service, challenges, phone }, readings, { by = phone, sent = {} } = {}) {
  const { challenge } = challenges.issue('s1');
  const signature = by.sign(proximityPayload({ challenge, sessionId: 'c1', readings }));
  return service.report('c1', 's1', { challenge, publicKey: by.publicKey, signature, readings, ...sent });
}

// ---------- room codes ----------

test('room code: 12 bytes, the same for 10 s, then a new one; the old one still counts until 40 s', () => {
  const s = setup();
  const first = s.roomCodes.current('c1');
  assert.equal(Buffer.from(first.code, 'base64url').length, 12);
  s.wait(9_999);
  assert.equal(s.roomCodes.current('c1').code, first.code);
  s.wait(1);
  assert.notEqual(s.roomCodes.current('c1').code, first.code);
  s.wait(30_000);
  assert.equal(s.roomCodes.sessionOf(first.code), 'c1');
  s.wait(1);
  assert.equal(s.roomCodes.sessionOf(first.code), null);
});

// ---------- evidence ----------

test('evidence: the levels follow the median, and one message is not enough', () => {
  const level = (...levels) =>
    ProximityEvidence.from({ sessionId: 'c1', readings: heard('x', ...levels), sessionOf: () => 'c1', ownBroadcasting: true }).level;
  assert.equal(level(-75, -75), 'STRONG');
  assert.equal(level(-76, -76), 'SOME');
  assert.equal(level(-85, -85), 'SOME');
  assert.equal(level(-86, -86), 'NONE');
  assert.equal(level(-40), 'NONE');
  assert.equal(level(-95, -95, -40), 'NONE'); // one lucky reading does not lift the median
});

test('evidence: codes of the same laptop count together, unknown and old codes do not count', async () => {
  const s = setup();
  const { code: a } = s.roomCodes.current('c1');
  s.wait(10_000);
  const { code: b } = s.roomCodes.current('c1');
  await send(s, [...heard(a, -70), ...heard(b, -72), ...heard('A'.repeat(16), -30, -30)]);
  const [row] = await s.service.getEvidence('c1', 'p1');
  assert.equal(row.studentId, 's1');
  assert.equal(row.level, 'STRONG');
  assert.equal(row.signalDbm, -71);

  const late = setup();
  const { code } = late.roomCodes.current('c1');
  late.wait(40_001);
  await send(late, heard(code, -50, -50));
  assert.equal((await late.service.getEvidence('c1', 'p1'))[0].level, 'NONE');
});

test('hearing nothing never hurts: no points, no review', async () => {
  const s = setup();
  s.roomCodes.current('c1');
  await send(s, []);
  assert.equal(s.record.reviewStatus, null);
  assert.equal(s.record.riskScore, 10);
});

test('a later weaker report does not replace stronger evidence', async () => {
  const s = setup();
  const { code } = s.roomCodes.current('c1');
  await send(s, heard(code, -60, -60));
  await send(s, heard(code, -84, -84));
  assert.equal((await s.service.getEvidence('c1', 'p1'))[0].level, 'STRONG');
});

test('every report tells the professor\'s page, a refused one does not', async () => {
  const s = setup();
  const { code } = s.roomCodes.current('c1');
  await send(s, heard(code, -60, -60));
  assert.deepEqual(s.published, [{ topic: 'session:c1', type: 'attendance', data: { studentId: 's1', status: 'PRESENT' } }]);
  await assert.rejects(send(s, [], { by: newPhone() }));
  assert.equal(s.published.length, 1);
});

test('evidence is only for the session\'s professor', async () => {
  await assert.rejects(setup().service.getEvidence('c1', 'p2'), { code: 'FORBIDDEN' });
});

// ---------- another class's laptop ----------

test('another class 10 dB louder sends the scan to review once', async () => {
  const s = setup();
  const own = s.roomCodes.current('c1').code;
  const other = s.roomCodes.current('c2').code;
  const readings = [...heard(own, -80, -80), ...heard(other, -70, -70)];
  await send(s, readings);
  await send(s, readings);
  assert.equal(s.record.reviewStatus, 'PENDING');
  assert.equal(s.record.riskScore, 50);
  assert.deepEqual(s.record.riskReasons, ['NEW_DEVICE', 'BLUETOOTH_OTHER_ROOM']);
  assert.equal(s.record.status, 'PRESENT');
});

test('another class a little louder, very weak, or while our own laptop is silent changes nothing', async () => {
  const close = setup();
  const own = close.roomCodes.current('c1').code;
  const other = close.roomCodes.current('c2').code;
  await send(close, [...heard(own, -79, -79), ...heard(other, -70, -70)]);
  await send(close, heard(other, -86, -86));
  assert.equal(close.record.reviewStatus, null);

  const silent = setup();
  await send(silent, heard(silent.roomCodes.current('c2').code, -50, -50));
  assert.equal(silent.record.reviewStatus, null);
});

test('a scan the professor already confirmed stays confirmed', async () => {
  const s = setup();
  s.roomCodes.current('c1');
  s.record.reviewStatus = 'CONFIRMED';
  await send(s, heard(s.roomCodes.current('c2').code, -50, -50));
  assert.equal(s.record.reviewStatus, 'CONFIRMED');
});

// ---------- classmates ----------

/** Students s1…sN who have all just scanned in c1, each with their own phone. */
function classOf(size, options) {
  const s = setup(options);
  const phones = new Map([['s1', s.phone]]);
  for (let n = 2; n <= size; n += 1) {
    phones.set(`s${n}`, newPhone());
    s.repository.records.push({ ...s.record, id: `r${n}`, studentId: `s${n}`, riskReasons: [] });
  }
  s.repository.findDeviceByStudent = async (id) => ({ studentId: id, deviceHash: phones.get(id).hash });
  const report = (studentId, readings) => {
    const { challenge } = s.challenges.issue(studentId);
    const phone = phones.get(studentId);
    const signature = phone.sign(proximityPayload({ challenge, sessionId: 'c1', readings }));
    return s.service.report('c1', studentId, { challenge, publicKey: phone.publicKey, signature, readings });
  };
  const codeOf = async (studentId) => (await s.service.issuePeerCode('c1', studentId)).code;
  const levels = async () =>
    Object.fromEntries((await s.service.getEvidence('c1', 'p1')).map((e) => [e.studentId, e.classmates || e.level]));
  return { ...s, report, codeOf, levels };
}

test('chain: two connected classmates are needed, at most four steps from the laptop', () => {
  const links = new ClassmateLinks();
  // Rows of two; everybody hears both students of the row in front.
  for (let row = 2; row <= 5; row += 1) {
    for (const a of ['a', 'b']) for (const b of ['a', 'b']) links.add(`${a}${row}`, `${b}${row - 1}`);
  }
  links.add('single', 'a1');
  const connected = links.connected(['a1', 'b1']);
  assert.deepEqual([...connected.keys()].sort(), ['a2', 'a3', 'a4', 'b2', 'b3', 'b4']);
  assert.equal(connected.get('a2'), 2);
  assert.equal(links.connected([]).size, 0); // a group of friends elsewhere hears only itself
});

test('classmates: the back row is connected through two students near the laptop, whoever listened', async () => {
  const s = classOf(4);
  const room = s.roomCodes.current('c1').code;
  const back = await s.codeOf('s3'); // scanned first, heard nothing
  await s.report('s1', [...heard(room, -60, -60), ...heard(back, -80, -80)]);
  assert.deepEqual(await s.levels(), { s1: 'STRONG' }); // one witness is not enough
  const front = await s.codeOf('s2');
  await s.report('s2', heard(room, -70, -70));
  await s.report('s3', heard(front, -80, -80));
  await s.report('s4', heard(front, -80, -80));
  assert.deepEqual(await s.levels(), { s1: 'STRONG', s2: 'STRONG', s3: 2, s4: 'NONE' });
});

test('classmates: weak, single, own, old and other sessions\' codes connect nobody', async () => {
  const s = classOf(3);
  const room = s.roomCodes.current('c1').code;
  const codes = [await s.codeOf('s1'), await s.codeOf('s2')];
  const own = await s.codeOf('s3');
  await s.report('s1', heard(room, -60, -60));
  await s.report('s2', heard(room, -60, -60));
  await s.report('s3', [...heard(codes[0], -86, -86), ...heard(codes[1], -50), ...heard(own, -40, -40)]);
  assert.equal((await s.levels()).s3, 'NONE');

  s.repository.records.push({ ...s.record, id: 'x', sessionId: 'c2', studentId: 's1' });
  const { code: elsewhere } = await s.service.issuePeerCode('c2', 's1');
  await s.report('s3', [...heard(elsewhere, -50, -50), ...heard(codes[1], -50, -50)]);
  assert.equal((await s.levels()).s3, 'NONE');

  s.all.c1.isSecondCheckRunning = () => true;
  s.wait(150_001);
  await s.report('s3', codes.flatMap((code) => heard(code, -50, -50)));
  assert.equal((await s.levels()).s3, 'NONE');
});

test('classmates: a code needs the switch and the student\'s own fresh scan', async () => {
  await assert.rejects(setup({ bluetoothPeers: false }).service.issuePeerCode('c1', 's1'), { code: 'INVALID_STATE' });
  await assert.rejects(setup({ bluetoothLaptop: false }).service.issuePeerCode('c1', 's1'), { code: 'INVALID_STATE' });
  const s = setup();
  await assert.rejects(s.service.issuePeerCode('c1', 's2'), { code: 'INVALID_STATE' });
  s.wait(120_001);
  await assert.rejects(s.service.issuePeerCode('c1', 's1'), { code: 'INVALID_STATE' });
});

test('evidence belongs to one scan: a new record of the student starts from nothing', async () => {
  const s = setup();
  const { code } = s.roomCodes.current('c1');
  await send(s, heard(code, -50, -50));
  s.record.id = 'r1-again';
  assert.deepEqual(await s.service.getEvidence('c1', 'p1'), []);
  await send(s, heard(code, -84, -84));
  assert.equal((await s.service.getEvidence('c1', 'p1'))[0].signalDbm, -84);
});

// ---------- the separate request ----------

test('a report cannot be changed, replayed or sent by another phone', async () => {
  const s = setup();
  const { code } = s.roomCodes.current('c1');
  await assert.rejects(send(s, heard(code, -90, -90), { sent: { readings: heard(code, -40, -40) } }), { reason: 'SIGNATURE_INVALID' });
  await assert.rejects(send(s, [], { by: newPhone() }), { reason: 'DEVICE_MISMATCH' });

  const { challenge } = s.challenges.issue('s1');
  const signature = s.phone.sign(proximityPayload({ challenge, sessionId: 'c1', readings: [] }));
  const report = { challenge, publicKey: s.phone.publicKey, signature, readings: [] };
  await s.service.report('c1', 's1', report);
  await assert.rejects(s.service.report('c1', 's1', report), { reason: 'CHALLENGE_INVALID' });
});

test('a scan signature is not a report signature, and scanPayload is unchanged', async () => {
  const s = setup();
  const { challenge } = s.challenges.issue('s1');
  const signature = s.phone.sign(scanPayload({ challenge, token: 'c1', location: null }));
  const report = { challenge, publicKey: s.phone.publicKey, signature, readings: [] };
  await assert.rejects(s.service.report('c1', 's1', report), { reason: 'SIGNATURE_INVALID' });
  // Pages that are open or cached sign exactly this text.
  assert.equal(
    scanPayload({ challenge: 'c', token: 't', location: { latitude: 1, longitude: 2, accuracy: 3 } }),
    '["attendly-scan-v1","c","t",[1,2,3]]',
  );
});

test('a report needs the student\'s own scan of the last two minutes, or the second check', async () => {
  const s = setup();
  s.wait(120_000);
  await send(s, []);
  s.wait(1);
  await assert.rejects(send(s, []), { code: 'INVALID_STATE' });

  const second = setup({ secondCheck: true });
  second.wait(3_600_000);
  await send(second, []);

  for (const change of [{ method: 'MANUAL' }, { status: 'ABSENT' }]) {
    const other = setup();
    Object.assign(other.record, change);
    await assert.rejects(send(other, []), { code: 'INVALID_STATE' });
  }
  const none = setup();
  none.repository.records = [];
  await assert.rejects(send(none, []), { code: 'INVALID_STATE' });
});

test('proximity over HTTP: roles, shapes, and the student learns nothing from the answer', async () => {
  const s = setup();
  let user = { id: 'p1', role: 'PROFESSOR' };
  const guard = {
    requireRole: (...roles) => (req, res, next) => {
      req.user = user;
      return roles.includes(user.role) ? next() : res.status(403).json({});
    },
    currentUser: (req) => req.user,
  };
  const app = express();
  app.use(express.json());
  app.use('/api/attendance', ProximityRoutes.create(new ProximityController(s.service, guard), guard));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const call = (path, body) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/attendance/sessions/c1/${path}`, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  try {
    const { code } = s.roomCodes.current('c1');
    assert.equal((await call('proximity', {})).status, 403); // professors do not report

    user = { id: 's1', role: 'STUDENT' };
    assert.equal((await call('proximity')).status, 403);
    assert.equal((await call('proximity', { readings: [] })).status, 400);

    const { challenge } = s.challenges.issue('s1');
    const readings = heard(code, -60, -62);
    const signature = s.phone.sign(proximityPayload({ challenge, sessionId: 'c1', readings }));
    const res = await call('proximity', { challenge, publicKey: s.phone.publicKey, signature, readings });
    assert.equal(res.status, 204);
    assert.equal(await res.text(), '');

    const mine = await call('proximity/code', {});
    assert.equal(mine.status, 201);
    assert.match((await mine.json()).code, /^[\w-]{16}$/);

    user = { id: 'p1', role: 'PROFESSOR' };
    assert.equal((await call('proximity/code', {})).status, 403);
    const [row] = await (await call('proximity')).json();
    assert.equal(row.level, 'STRONG');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
