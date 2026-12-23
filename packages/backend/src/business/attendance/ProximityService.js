import {
  AttendanceMethod,
  AttendanceStatus,
  proximityPayload,
  RiskReason,
  ScanRejectReason,
  SessionEventType,
  sessionTopic,
} from '@attendly/shared';
import { InvalidStateError } from '../../common/errors/domain-errors.js';
import { ProximityEvidence } from './ProximityEvidence.js';
import { RiskSignal } from './RiskSignal.js';
import { ScanKey } from './ScanKey.js';
import { ScanRejectedError } from './ScanRejectedError.js';

/** How long after the scan the phone may still report: up to 20 s of listening and a slow network. */
const REPORT_MS = 2 * 60_000;
/** Evidence is kept this long, so the professor can still use it when reviewing after class. */
const KEEP_MS = 24 * 60 * 60_000;

/**
 * Bluetooth evidence that a student was near the professor's laptop. The phone reports it in its own request
 * after the scan, so a scan never waits for Bluetooth and scanPayload() stays as it is.
 * No report means "no evidence", never "absent": the website and iPhones cannot send one.
 * Evidence is in memory (one server instance); a restart forgets it, but not a scan it sent to review.
 */
export class ProximityService {
  #repository;
  #sessions;
  #challenges;
  #roomCodes;
  #events;
  #now;
  /** @type {Map<string, Map<string, {evidence: ProximityEvidence, reportedAt: Date}>>} by session, then student */
  #reports = new Map();

  /**
   * @param {object} deps
   * @param {import('../../data/attendance/AttendanceRepository.js').AttendanceRepository} deps.repository
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {import('./ScanChallengeStore.js').ScanChallengeStore} deps.challenges the one behind POST /challenge
   * @param {import('./RoomCodeStore.js').RoomCodeStore} deps.roomCodes
   * @param {{ publish(topic: string, type: string, data: object): unknown } | null} [deps.events]
   * @param {() => Date} [deps.now]
   */
  constructor({ repository, sessions, challenges, roomCodes, events = null, now = () => new Date() }) {
    this.#repository = repository;
    this.#sessions = sessions;
    this.#challenges = challenges;
    this.#roomCodes = roomCodes;
    this.#events = events;
    this.#now = now;
  }

  /**
   * Pre: signed by the student's registered phone over proximityPayload(), with an unused challenge; the
   * student's own scan in this open session was accepted at most two minutes ago (or the second check is running).
   * Post: the strongest evidence of the student is kept. If another class's laptop was clearly louder, the scan
   * goes to review, unless the professor has already decided it.
   * @param {string} sessionId
   * @param {string} studentId
   * @param {{challenge: string, publicKey: string, signature: string, readings: {code: string, rssi: number}[]}} report
   * @returns {Promise<void>} nothing, so a student cannot tune a cheat with the answer
   */
  async report(sessionId, studentId, { challenge, publicKey, signature, readings }) {
    const key = ScanKey.parse(publicKey);
    if (!key?.verify(proximityPayload({ challenge, sessionId, readings }), signature)) {
      throw new ScanRejectedError(ScanRejectReason.SIGNATURE_INVALID);
    }
    if (!this.#challenges.consume(challenge, studentId)) throw new ScanRejectedError(ScanRejectReason.CHALLENGE_INVALID);
    const device = await this.#repository.findDeviceByStudent(studentId);
    if (device?.deviceHash !== key.fingerprint) throw new ScanRejectedError(ScanRejectReason.DEVICE_MISMATCH);

    const session = await this.#sessions.getSession(sessionId);
    ProximityService.assertUsesBluetooth(session);
    const record = await this.#repository.findBySessionAndStudent(sessionId, studentId);
    this.#assertJustScanned(session, record);

    const evidence = ProximityEvidence.from({
      sessionId,
      readings,
      sessionOf: (code) => this.#roomCodes.sessionOf(code),
      ownBroadcasting: this.#roomCodes.isBroadcasting(sessionId),
    });
    this.#keep(sessionId, studentId, evidence);
    if (evidence.otherRoom) await this.#sendToReview(record);
    this.#publish(record); // the professor's page loads the evidence
  }

  /**
   * For the professor of the session.
   * @returns {Promise<{studentId: string, level: string, signalDbm: number | null, otherRoom: boolean, reportedAt: Date}[]>}
   *   only students whose phone reported
   * @throws NotFoundError, ForbiddenError
   */
  async getEvidence(sessionId, professorId) {
    await this.#sessions.getOwnSession(sessionId, professorId);
    return [...(this.#reports.get(sessionId) ?? [])].map(([studentId, { evidence, reportedAt }]) => ({
      studentId,
      level: evidence.level,
      signalDbm: evidence.signalDbm,
      otherRoom: evidence.otherRoom,
      reportedAt,
    }));
  }

  /** The session is open and its rules use the laptop's Bluetooth. @throws InvalidStateError */
  static assertUsesBluetooth(session) {
    if (session.status !== 'OPEN') throw new InvalidStateError('Seanca nuk është e hapur.');
    if (!session.security?.bluetoothLaptop) throw new InvalidStateError('Kjo seancë nuk përdor Bluetooth.');
  }

  // ---------- helpers ----------

  #assertJustScanned(session, record) {
    const now = this.#now();
    const scanned =
      record?.method === AttendanceMethod.QR &&
      [AttendanceStatus.PRESENT, AttendanceStatus.LATE].includes(record.status) &&
      (now - record.scannedAt <= REPORT_MS || session.isSecondCheckRunning(now));
    if (!scanned) throw new InvalidStateError('Skanoni së pari kodin QR.');
  }

  #keep(sessionId, studentId, evidence) {
    const now = this.#now();
    for (const [id, students] of this.#reports) {
      if ([...students.values()].every(({ reportedAt }) => now - reportedAt > KEEP_MS)) this.#reports.delete(id);
    }
    const students = this.#reports.get(sessionId) ?? new Map();
    if (evidence.isStrongerThan(students.get(studentId)?.evidence)) {
      students.set(studentId, { evidence, reportedAt: now });
    }
    this.#reports.set(sessionId, students);
  }

  async #sendToReview({ id }) {
    const { reason, points } = RiskSignal.of(RiskReason.BLUETOOTH_OTHER_ROOM);
    await this.#repository.addRiskForReview(id, reason, points);
  }

  #publish({ sessionId, studentId, status }) {
    try {
      this.#events?.publish(sessionTopic(sessionId), SessionEventType.ATTENDANCE, { studentId, status });
    } catch (err) {
      console.error('Proximity event publish failed:', err);
    }
  }
}
