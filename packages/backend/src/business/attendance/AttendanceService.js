import {
  AttendanceMethod,
  AttendanceStatus,
  CHECK_OUT_AFTER_MS,
  MANUAL_STATUSES,
  ReviewStatus,
  RiskReason,
  ScanRejectReason,
  SessionEventType,
  scanPayload,
  sessionTopic,
} from '@attendly/shared';
import {
  ForbiddenError,
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { IAttendanceService } from './IAttendanceService.js';
import { ScanContext } from './ScanContext.js';
import { ScanKey } from './ScanKey.js';
import { ScanRejectedError } from './ScanRejectedError.js';

const NOTE_MIN = 3;
const NOTE_MAX = 300;

/**
 * Also implements the sessions module's SessionClosedListener (onSessionClosed), and is itself a
 * subject (Observer): AbsencesRecordedListeners hear about every new ABSENT record.
 *
 * `sessions` is the ISessionsService of the sessions module, injected by app.js. Expected contract:
 *  - validateToken(value) -> ClassSession, throws an error named 'InvalidTokenError'
 *                            (its reason is SCAN_CLOSED when scanning time is over)
 *  - getSession(id)       -> ClassSession, throws NotFoundError
 *  - confirmSecondCheck(sessionId, studentId) -> boolean
 *  - ClassSession: { id, courseId, professorId, status, startTime: Date, lateAfterMinutes, room,
 *                    groups: {id, name}[], date: Date, security, isScanWindowOpen(now), isSecondCheckRunning(now) }
 */
export class AttendanceService extends IAttendanceService {
  #repository;
  #sessions;
  #validator;
  #challenges;
  #visits;
  #bans;
  #audit;
  #events;
  #now;
  /** @type {import('./AbsencesRecordedListener.js').AbsencesRecordedListener[]} */
  #absenceListeners = [];

  /**
   * @param {object} deps
   * @param {import('../../data/attendance/AttendanceRepository.js').AttendanceRepository} deps.repository
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {import('./ScanValidator.js').ScanValidator} deps.validator
   * @param {import('./ScanChallengeStore.js').ScanChallengeStore} deps.challenges shared with the ChallengeRule
   * @param {import('./VisitService.js').VisitService} deps.visits students who follow a lecture with another group
   * @param {Pick<import('../../data/attendance/BanRepository.js').BanRepository, 'findByProfessor'>} [deps.bans]
   *   banned students get no limit warning for the sessions they miss
   * @param {import('../audit/AuditService.js').AuditService} [deps.audit]
   * @param {{ publish(topic: string, type: string, data: object): unknown } | null} [deps.events]
   *   publisher of live events for the professor's page (EventHub in app.js)
   * @param {() => Date} [deps.now]
   */
  constructor({ repository, sessions, validator, challenges, visits, bans = null, audit = null, events = null, now = () => new Date() }) {
    super();
    this.#repository = repository;
    this.#sessions = sessions;
    this.#validator = validator;
    this.#challenges = challenges;
    this.#visits = visits;
    this.#bans = bans;
    this.#audit = audit;
    this.#events = events;
    this.#now = now;
  }

  issueChallenge(studentId) {
    return this.#challenges.issue(studentId);
  }

  /**
   * Pre: the QR token is valid and its session open; every ScanRule passes; scanning time is not
   * over (during the second check, and on the way out, students who are already marked may still scan).
   * Post: one PRESENT/LATE record for (session, student), waiting for the professor's review when the
   * rules' risk points reach the threshold; during the second check the student is also confirmed.
   * With another group than the student's own, it is a visit: it may replace a session they missed, and the
   * answer has `visit` with the names of both.
   * In a session with "Skanim në dalje", a marked student's later scan stores when they left; the last one counts.
   * Whatever the outcome, the attempt is written to the scan log (with location, device and IP), so
   * the professor can see cheating.
   */
  async scan(
    tokenValue,
    studentId,
    { location = null, publicKey = null, signature = null, challenge = null, verification = null, ip = null } = {},
  ) {
    const deviceHash = ScanKey.parse(publicKey)?.fingerprint ?? null;
    const attempt = { studentId, sessionId: null, location, deviceHash, ip };
    try {
      const session = await this.#sessionForToken(tokenValue);
      attempt.sessionId = session.id;
      const scannedAt = this.#now();
      const secondCheck = session.isSecondCheckRunning(scannedAt);
      // A scan that cannot count is refused before the rules run, because the last rule registers a phone.
      const repeatScans = secondCheck || session.security?.checkOut;
      const marked = repeatScans ? await this.#repository.findBySessionAndStudent(session.id, studentId) : null;
      if (marked && marked.status !== AttendanceStatus.PRESENT && marked.status !== AttendanceStatus.LATE) {
        throw new ScanRejectedError(ScanRejectReason.ALREADY_SCANNED);
      }
      const checkOut = Boolean(marked) && !secondCheck;
      if (checkOut && scannedAt - (marked.leftAt ?? marked.scannedAt) < CHECK_OUT_AFTER_MS) {
        throw new ScanRejectedError(ScanRejectReason.ALREADY_SCANNED); // the same scan twice, not an exit
      }
      if (!marked && !session.isScanWindowOpen(scannedAt)) throw new ScanRejectedError(ScanRejectReason.SCAN_CLOSED);

      const payload = scanPayload({ challenge, token: tokenValue, location });
      const risk = await this.#validator.validate(
        new ScanContext({
          studentId,
          session,
          scannedAt,
          location,
          deviceHash,
          publicKey,
          signature,
          challenge,
          verification,
          payload,
          ip,
          secondCheck,
          checkOut,
        }),
      );
      attempt.distanceMeters = risk.details.distanceMeters;
      if (marked) return checkOut ? await this.#leave(marked, scannedAt) : await this.#confirmPresence(marked);

      const homeGroup = await this.#repository.findHomeGroup(studentId);
      const lateAfter = session.startTime.getTime() + session.lateAfterMinutes * 60_000;
      const record = await this.#repository.create({
        sessionId: session.id,
        studentId,
        scannedAt,
        status: scannedAt.getTime() <= lateAfter ? AttendanceStatus.PRESENT : AttendanceStatus.LATE,
        method: AttendanceMethod.QR,
        reviewStatus: risk.needsReview ? ReviewStatus.PENDING : null,
        riskScore: risk.points,
        riskReasons: risk.reasons,
        homeGroupId: homeGroup?.id ?? null,
      });
      if (!record) throw new ScanRejectedError(ScanRejectReason.ALREADY_SCANNED);
      this.#publish(session.id, SessionEventType.ATTENDANCE, { studentId, status: record.status });
      // Arrived during the check: the first scan confirms presence too.
      if (secondCheck) await this.#sessions.confirmSecondCheck(session.id, studentId);
      if (!homeGroup || !this.#visits.isVisit(session, homeGroup.id)) return record;
      await this.#settleVisits(session, [studentId]);
      return { ...record, visit: { groups: session.groups.map(({ name }) => name), homeGroup: homeGroup.name } };
    } catch (err) {
      attempt.error = err;
      throw err;
    } finally {
      await this.#logAttempt(attempt);
    }
  }

  /**
   * Post: the students of the session's groups (or of the whole course) without a record are ABSENT, except
   * those who already followed it with another group that week: they are COVERED.
   */
  async onSessionClosed(sessionId) {
    const session = await this.#sessions.getSession(sessionId);
    if (session.status !== 'CLOSED') throw new InvalidStateError('Seanca nuk është e mbyllur.');
    const groupIds = (session.groups ?? []).map(({ id }) => id);
    const missing = (await this.#repository.createAbsentForMissing(sessionId, session.courseId, groupIds)) ?? [];
    const covered = await this.#settleVisits(session, missing);
    const absent = missing.filter((id) => !covered.has(id));
    if (missing.length > 0) this.#publish(sessionId, SessionEventType.ATTENDANCE, { absences: absent.length });
    await this.#absencesRecorded(session, absent);
  }

  async markExcused(recordId) {
    const changed = await this.#repository.changeStatus(
      recordId,
      AttendanceStatus.ABSENT,
      AttendanceStatus.EXCUSED,
    );
    if (changed) {
      const { sessionId, studentId } = await this.getRecord(recordId);
      this.#publish(sessionId, SessionEventType.ATTENDANCE, { studentId, status: AttendanceStatus.EXCUSED });
      return;
    }
    await this.getRecord(recordId); // NotFoundError if it does not exist
    throw new InvalidStateError('Vetëm një mungesë mund të arsyetohet.');
  }

  async getRecord(recordId) {
    const record = await this.#repository.findById(recordId);
    if (!record) throw new NotFoundError('Regjistrimi i prezencës nuk u gjet.');
    return record;
  }

  async getRecords(courseId, from, to, { all = false } = {}) {
    if (!(from <= to)) throw new InvalidInputError('"from" nuk mund të jetë pas "to".');
    const records = await this.#repository.findWithSessions({ courseId, from, to });
    return (all ? records : this.#visits.counted(records)).map(withoutSession);
  }

  async getStudentRecords(studentId) {
    const records = await this.#repository.findWithSessions({ studentIds: [studentId] });
    return this.#visits.counted(records).map(withoutSession);
  }

  isPaymentOverdue(studentId) {
    return this.#repository.isPaymentOverdue(studentId);
  }

  async getSessionRecords(sessionId, professorId) {
    await this.#ownSession(sessionId, professorId);
    return this.#repository.findBySession(sessionId);
  }

  async getSessionRoster(sessionId, professorId) {
    const session = await this.#ownSession(sessionId, professorId);
    const rows = await this.#repository.findRoster(sessionId, session.courseId);
    if (!session.groups?.length) return rows.map((row) => ({ ...row, group: null, guest: false, usualProfessor: null }));

    const isGuest = ({ group }) => this.#visits.isVisit(session, group?.id ?? null);
    const guestGroups = [...new Set(rows.filter((row) => row.group && isGuest(row)).map(({ group }) => group.id))];
    const professors = guestGroups.length > 0 ? await this.#repository.findUsualProfessors(session.courseId, guestGroups) : new Map();
    return rows.map((row) => {
      const guest = isGuest(row);
      return { ...row, guest, usualProfessor: (guest && professors.get(row.group?.id)) || null };
    });
  }

  async getFlaggedAttempts(sessionId, professorId) {
    await this.#ownSession(sessionId, professorId);
    return this.#repository.findFlaggedAttempts(sessionId);
  }

  /**
   * Pre: the actor conducts the session, it is OPEN or CLOSED, the student is enrolled and has no
   * record yet, the status is PRESENT/LATE/ABSENT (a student of another group cannot be ABSENT) and the note
   * has 3–300 characters.
   * Post: a MANUAL record with the professor and the note; an audit entry.
   */
  async markManually(sessionId, studentId, status, note, actor) {
    const text = AttendanceService.#checkManual(status, note);
    const session = await this.#ownSession(sessionId, actor.id);
    if (session.status !== 'OPEN' && session.status !== 'CLOSED') {
      throw new InvalidStateError('Prezenca shënohet vetëm në një seancë të hapur ose të mbyllur.');
    }
    if (!(await this.#repository.isEnrolled(studentId, session.courseId))) {
      throw new InvalidStateError('Studenti nuk është i regjistruar në këtë lëndë.');
    }
    const homeGroupId = (await this.#repository.findHomeGroup(studentId))?.id ?? null;
    if (status === AttendanceStatus.ABSENT && this.#visits.isVisit(session, homeGroupId)) {
      throw new InvalidStateError('Studenti është në grup tjetër: nuk kishte pse të ishte në këtë seancë.');
    }
    const record = await this.#repository.create({
      sessionId,
      studentId,
      homeGroupId,
      scannedAt: null,
      status,
      method: AttendanceMethod.MANUAL,
      markedById: actor.id,
      note: text,
    });
    if (!record) throw new InvalidStateError('Studenti është shënuar tashmë. Ndryshoni statusin e tij.');
    await this.#record(actor, AuditAction.ATTENDANCE_MARKED, record.id, { sessionId, studentId, status, note: text });
    return this.#afterChange(session, record);
  }

  /**
   * Pre: the actor conducts the record's session, the record is not EXCUSED (that comes from a
   * justification) nor COVERED when the new status is ABSENT (the visit decides that), the new status
   * differs, and the note has 3–300 characters.
   * Post: the record has the new status, method MANUAL, the professor and the note; an audit entry
   * with the old and the new status. A pending review is settled by it
   * (ABSENT rejects the scan, see reviewRecord). If a visit was undone, the absence it replaced comes back.
   */
  async changeStatus(recordId, status, note, actor) {
    const text = AttendanceService.#checkManual(status, note);
    const record = await this.getRecord(recordId);
    const { sessionId, studentId, status: from } = record;
    const session = await this.#ownSession(sessionId, actor.id);
    if (from === AttendanceStatus.EXCUSED) {
      throw new InvalidStateError('Një mungesë e arsyetuar nuk mund të ndryshohet.');
    }
    if (from === AttendanceStatus.COVERED && status === AttendanceStatus.ABSENT) {
      throw new InvalidStateError('Studenti e ndoqi këtë orë me grup tjetër. Mungesa kthehet vetëm nëse refuzohet prezenca atje.');
    }
    if (from === status) throw new InvalidStateError('Studenti e ka tashmë këtë status.');

    const pending = record.reviewStatus === ReviewStatus.PENDING;
    const rejected = pending && status === AttendanceStatus.ABSENT;
    const updated = await this.#repository.updateManual(recordId, from, {
      status,
      method: AttendanceMethod.MANUAL,
      markedById: actor.id,
      note: text,
      ...(pending && { reviewStatus: rejected ? ReviewStatus.REJECTED : ReviewStatus.CONFIRMED }),
    });
    if (!updated) throw new InvalidStateError('Regjistrimi ndryshoi ndërkohë. Rifreskoni listën.');
    const deviceRemoved = rejected && (await this.#forgetDeviceOf(record));
    await this.#record(actor, AuditAction.ATTENDANCE_CHANGED, recordId, {
      sessionId,
      studentId,
      from,
      to: status,
      note: text,
      ...(deviceRemoved && { deviceRemoved }),
    });
    return this.#afterChange(session, updated);
  }

  /**
   * Pre: the actor conducts the record's session, its review is PENDING, the decision is CONFIRMED or
   * REJECTED; rejecting needs a note of 3–300 characters.
   * Post: CONFIRMED keeps the status; REJECTED makes the student ABSENT (MANUAL, with the note)
   * and forgets the phone if this scan registered it, so it cannot pass the next session. If it was a visit,
   * the absence it replaced comes back.
   * An audit entry; of two simultaneous decisions only the first counts.
   */
  async reviewRecord(recordId, decision, note, actor) {
    const rejected = decision === ReviewStatus.REJECTED;
    if (!rejected && decision !== ReviewStatus.CONFIRMED) {
      throw new InvalidInputError('Vendimi duhet të jetë CONFIRMED ose REJECTED.');
    }
    const text = rejected ? AttendanceService.#checkManual(AttendanceStatus.ABSENT, note) : null;
    const record = await this.getRecord(recordId);
    const { sessionId, studentId, status: from } = record;
    const session = await this.#ownSession(sessionId, actor.id);

    const change = rejected
      ? { status: AttendanceStatus.ABSENT, method: AttendanceMethod.MANUAL, markedById: actor.id, note: text }
      : {};
    const updated = await this.#repository.settleReview(recordId, { reviewStatus: decision, ...change });
    if (!updated) throw new InvalidStateError('Ky skanim nuk është në pritje të shqyrtimit.');
    const deviceRemoved = rejected && (await this.#forgetDeviceOf(record));
    await this.#record(actor, AuditAction.ATTENDANCE_REVIEWED, recordId, {
      sessionId,
      studentId,
      decision,
      riskScore: record.riskScore,
      riskReasons: record.riskReasons,
      ...(rejected && { from, to: updated.status, note: text, deviceRemoved }),
    });
    return this.#afterChange(session, updated);
  }

  resetDevice(studentId) {
    return this.#repository.deleteDevice(studentId);
  }

  addAbsencesRecordedListener(listener) {
    if (typeof listener?.onAbsencesRecorded !== 'function') {
      throw new InvalidInputError('Dëgjuesi duhet të ketë metodën onAbsencesRecorded.');
    }
    // Registering the same listener twice must not notify it twice.
    if (!this.#absenceListeners.includes(listener)) this.#absenceListeners.push(listener);
  }

  // ---------- helpers ----------

  /**
   * After the professor changed a record: settles the student's visits, and tells the open pages and, about a
   * new absence, the listeners. An absence in another group's session is none for the student.
   * @returns the record as it is now
   */
  async #afterChange(session, record) {
    const { studentId } = record;
    const covered = await this.#settleVisits(session, [studentId]);
    const current = covered.has(studentId) ? await this.getRecord(record.id) : record;
    this.#publish(session.id, SessionEventType.ATTENDANCE, { studentId, status: current.status });
    if (current.status === AttendanceStatus.ABSENT && !this.#visits.isVisit(session, record.homeGroupId ?? null)) {
      await this.#absencesRecorded(session, [studentId]);
    }
    return current;
  }

  /**
   * Replaces missed sessions with visits, or brings absences back, in the week of the session. The pages of
   * the OTHER sessions that changed are told here, and the listeners hear about absences that came back.
   * @returns {Promise<Set<string>>} the students whose record in THIS session is now COVERED
   */
  async #settleVisits(session, studentIds) {
    const changes = await this.#visits.settle(session, studentIds);
    for (const { sessionId, studentId, status } of changes) {
      if (sessionId === session.id) continue;
      this.#publish(sessionId, SessionEventType.ATTENDANCE, { studentId, status });
      if (status === AttendanceStatus.ABSENT) await this.#absencesRecorded(await this.#sessions.getSession(sessionId), [studentId]);
    }
    const here = changes.filter((c) => c.sessionId === session.id && c.status === AttendanceStatus.COVERED);
    return new Set(here.map(({ studentId }) => studentId));
  }

  /** A rejected scan must not leave its phone registered. @returns {Promise<boolean>} whether one was removed */
  async #forgetDeviceOf({ sessionId, studentId, riskReasons }) {
    const registered = riskReasons.includes(RiskReason.NEW_DEVICE) || riskReasons.includes(RiskReason.LATE_DEVICE);
    return registered && this.#repository.deleteDeviceOfScan(sessionId, studentId);
  }

  async #sessionForToken(tokenValue) {
    try {
      return await this.#sessions.validateToken(tokenValue);
    } catch (err) {
      if (err.name !== 'InvalidTokenError') throw err;
      const closed = err.reason === ScanRejectReason.SCAN_CLOSED;
      throw new ScanRejectedError(closed ? ScanRejectReason.SCAN_CLOSED : ScanRejectReason.INVALID_TOKEN);
    }
  }

  /** A second scan during the second check: the record stays as it is, the confirmation is noted. */
  async #confirmPresence(record) {
    await this.#sessions.confirmSecondCheck(record.sessionId, record.studentId);
    return { ...record, secondCheck: true };
  }

  /** A scan on the way out: only the time is noted, the status stays as it is. */
  async #leave(record, leftAt) {
    // Rejected by the professor in the meantime: the student is absent and has nothing to leave.
    if (!(await this.#repository.saveLeft(record.id, leftAt))) throw new ScanRejectedError(ScanRejectReason.ALREADY_SCANNED);
    this.#publish(record.sessionId, SessionEventType.ATTENDANCE, { studentId: record.studentId, status: record.status });
    return { ...record, leftAt, checkOut: true };
  }

  /** Live event for the session's open pages; a publisher failure never breaks the operation. */
  #publish(sessionId, type, data) {
    try {
      this.#events?.publish(sessionTopic(sessionId), type, data);
    } catch (err) {
      console.error('Attendance event publish failed:', err);
    }
  }

  /**
   * Notifies the listeners one by one; a failing one is logged and does not stop the others. They do not hear
   * about students the session's professor banned: their absences count, but nobody is warned.
   */
  async #absencesRecorded(session, studentIds) {
    if (studentIds.length === 0) return;
    const bans = (await this.#bans?.findByProfessor(session.courseId, session.professorId)) ?? [];
    const banned = new Set(bans.map((ban) => ban.studentId));
    const heard = studentIds.filter((id) => !banned.has(id));
    if (heard.length === 0) return;
    const event = { sessionId: session.id, courseId: session.courseId, studentIds: heard };
    for (const listener of this.#absenceListeners) {
      try {
        await listener.onAbsencesRecorded(event);
      } catch (err) {
        console.error('AbsencesRecordedListener failed:', err);
      }
    }
  }

  async #ownSession(sessionId, professorId) {
    const session = await this.#sessions.getSession(sessionId);
    if (session.professorId !== professorId) throw new ForbiddenError('Nuk jeni profesori i kësaj seance.');
    return session;
  }

  /** A failing log write is reported but never changes the answer the student gets. */
  async #logAttempt({ studentId, sessionId, location, deviceHash, ip, distanceMeters, error }) {
    const rejected = error instanceof ScanRejectedError;
    try {
      await this.#repository.logAttempt({
        studentId,
        sessionId,
        result: error ? 'REJECTED' : 'ACCEPTED',
        reason: rejected ? error.reason : error ? 'ERROR' : null,
        flagged: rejected && error.flagged,
        latitude: location?.latitude ?? null,
        longitude: location?.longitude ?? null,
        accuracy: location?.accuracy ?? null,
        distanceMeters: (rejected ? error.details.distanceMeters : distanceMeters) ?? null,
        deviceHash,
        ip,
      });
    } catch (logError) {
      console.error('Scan attempt log write failed:', logError);
    }
    // After the write, so the professor's page finds the attempt when it reloads the list.
    if (rejected && error.flagged && sessionId) {
      this.#publish(sessionId, SessionEventType.FLAGGED, { studentId, reason: error.reason });
    }
  }

  static #checkManual(status, note) {
    if (!MANUAL_STATUSES.includes(status)) {
      throw new InvalidInputError('Statusi duhet të jetë PRESENT, LATE ose ABSENT.');
    }
    const text = typeof note === 'string' ? note.trim() : '';
    if (text.length < NOTE_MIN || text.length > NOTE_MAX) {
      throw new InvalidInputError(`Shkruani një shënim (${NOTE_MIN}–${NOTE_MAX} shkronja) pse e ndryshoni.`);
    }
    return text;
  }

  #record(actor, action, recordId, details) {
    return this.#audit?.record({
      action,
      actorId: actor.id,
      entityType: 'AttendanceRecord',
      entityId: recordId,
      details,
      ip: actor.ip ?? null,
    });
  }
}

/** The session was only needed by the visit rules. */
function withoutSession({ session: _session, ...record }) {
  return record;
}
