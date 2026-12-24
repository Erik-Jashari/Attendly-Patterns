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
 *                    security, isScanWindowOpen(now), isSecondCheckRunning(now) }
 */
export class AttendanceService extends IAttendanceService {
  #repository;
  #sessions;
  #validator;
  #challenges;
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
   * @param {import('../audit/AuditService.js').AuditService} [deps.audit]
   * @param {{ publish(topic: string, type: string, data: object): unknown } | null} [deps.events]
   *   publisher of live events for the professor's page (EventHub in app.js)
   * @param {() => Date} [deps.now]
   */
  constructor({ repository, sessions, validator, challenges, audit = null, events = null, now = () => new Date() }) {
    super();
    this.#repository = repository;
    this.#sessions = sessions;
    this.#validator = validator;
    this.#challenges = challenges;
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
      });
      if (!record) throw new ScanRejectedError(ScanRejectReason.ALREADY_SCANNED);
      this.#publish(session.id, SessionEventType.ATTENDANCE, { studentId, status: record.status });
      // Arrived during the check: the first scan confirms presence too.
      if (secondCheck) await this.#sessions.confirmSecondCheck(session.id, studentId);
      return record;
    } catch (err) {
      attempt.error = err;
      throw err;
    } finally {
      await this.#logAttempt(attempt);
    }
  }

  async onSessionClosed(sessionId) {
    const session = await this.#sessions.getSession(sessionId);
    if (session.status !== 'CLOSED') throw new InvalidStateError('Seanca nuk është e mbyllur.');
    const studentIds = (await this.#repository.createAbsentForMissing(sessionId, session.courseId)) ?? [];
    if (studentIds.length > 0) this.#publish(sessionId, SessionEventType.ATTENDANCE, { absences: studentIds.length });
    await this.#absencesRecorded(session, studentIds);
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

  async getRecords(courseId, from, to) {
    if (!(from <= to)) throw new InvalidInputError('"from" nuk mund të jetë pas "to".');
    return this.#repository.findByCourseAndPeriod(courseId, from, to);
  }

  getStudentRecords(studentId) {
    return this.#repository.findByStudent(studentId);
  }

  async getSessionRecords(sessionId, professorId) {
    await this.#ownSession(sessionId, professorId);
    return this.#repository.findBySession(sessionId);
  }

  async getSessionRoster(sessionId, professorId) {
    const session = await this.#ownSession(sessionId, professorId);
    return this.#repository.findRoster(sessionId, session.courseId);
  }

  async getFlaggedAttempts(sessionId, professorId) {
    await this.#ownSession(sessionId, professorId);
    return this.#repository.findFlaggedAttempts(sessionId);
  }

  /**
   * Pre: the actor conducts the session, it is OPEN or CLOSED, the student is enrolled and has no
   * record yet, the status is PRESENT/LATE/ABSENT and the note has 3–300 characters.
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
    const record = await this.#repository.create({
      sessionId,
      studentId,
      scannedAt: null,
      status,
      method: AttendanceMethod.MANUAL,
      markedById: actor.id,
      note: text,
    });
    if (!record) throw new InvalidStateError('Studenti është shënuar tashmë. Ndryshoni statusin e tij.');
    await this.#record(actor, AuditAction.ATTENDANCE_MARKED, record.id, { sessionId, studentId, status, note: text });
    this.#publish(sessionId, SessionEventType.ATTENDANCE, { studentId, status });
    if (status === AttendanceStatus.ABSENT) await this.#absencesRecorded(session, [studentId]);
    return record;
  }

  /**
   * Pre: the actor conducts the record's session, the record is not EXCUSED (that comes from a
   * justification), the new status differs, and the note has 3–300 characters.
   * Post: the record has the new status, method MANUAL, the professor and the note; an audit entry
   * with the old and the new status. A pending review is settled by it
   * (ABSENT rejects the scan, see reviewRecord).
   */
  async changeStatus(recordId, status, note, actor) {
    const text = AttendanceService.#checkManual(status, note);
    const record = await this.getRecord(recordId);
    const { sessionId, studentId, status: from } = record;
    const session = await this.#ownSession(sessionId, actor.id);
    if (from === AttendanceStatus.EXCUSED) {
      throw new InvalidStateError('Një mungesë e arsyetuar nuk mund të ndryshohet.');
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
    this.#publish(sessionId, SessionEventType.ATTENDANCE, { studentId, status });
    if (status === AttendanceStatus.ABSENT) await this.#absencesRecorded(session, [studentId]);
    return updated;
  }

  /**
   * Pre: the actor conducts the record's session, its review is PENDING, the decision is CONFIRMED or
   * REJECTED; rejecting needs a note of 3–300 characters.
   * Post: CONFIRMED keeps the status; REJECTED makes the student ABSENT (MANUAL, with the note)
   * and forgets the phone if this scan registered it, so it cannot pass the next session.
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
    this.#publish(sessionId, SessionEventType.ATTENDANCE, { studentId, status: updated.status });
    if (rejected) await this.#absencesRecorded(session, [studentId]);
    return updated;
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

  /** Notifies the listeners one by one; a failing one is logged and does not stop the others. */
  async #absencesRecorded(session, studentIds) {
    if (studentIds.length === 0) return;
    const event = { sessionId: session.id, courseId: session.courseId, studentIds: [...studentIds] };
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
