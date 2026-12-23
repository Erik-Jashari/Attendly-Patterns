import {
  AttendanceMethod,
  AttendanceStatus,
  ProximityLevel,
  proximityPayload,
  RiskReason,
  ScanRejectReason,
  SessionEventType,
  sessionTopic,
} from '@attendly/shared';
import { InvalidStateError } from '../../common/errors/domain-errors.js';
import { ClassmateLinks } from './ClassmateLinks.js';
import { PeerCodeStore } from './PeerCodeStore.js';
import { ProximityEvidence } from './ProximityEvidence.js';
import { RiskSignal } from './RiskSignal.js';
import { ScanKey } from './ScanKey.js';
import { ScanRejectedError } from './ScanRejectedError.js';

/** How long after the scan the phone may still report: up to 20 s of listening and a slow network. */
const REPORT_MS = 2 * 60_000;
/** Evidence is kept this long, so the professor can still use it when reviewing after class. */
const KEEP_MS = 24 * 60 * 60_000;

/**
 * Bluetooth evidence that a student was near the professor's laptop, directly or through classmates. The phone reports it in its own request
 * after the scan, so a scan never waits for Bluetooth and scanPayload() stays as it is.
 * No report means "no evidence", never "absent": the website and iPhones cannot send one.
 * Evidence is in memory (one server instance); a restart forgets it, but not a scan it sent to review.
 */
export class ProximityService {
  #repository;
  #sessions;
  #challenges;
  #roomCodes;
  #peerCodes;
  #events;
  #now;
  /** @type {Map<string, Map<string, {evidence: ProximityEvidence, recordId: string, reportedAt: Date}>>} by session, then student */
  #reports = new Map();
  /** @type {Map<string, ClassmateLinks>} by session */
  #links = new Map();

  /**
   * @param {object} deps
   * @param {import('../../data/attendance/AttendanceRepository.js').AttendanceRepository} deps.repository
   * @param {import('../sessions/ISessionsService.js').ISessionsService} deps.sessions
   * @param {import('./ScanChallengeStore.js').ScanChallengeStore} deps.challenges the one behind POST /challenge
   * @param {import('./RoomCodeStore.js').RoomCodeStore} deps.roomCodes
   * @param {PeerCodeStore} [deps.peerCodes]
   * @param {{ publish(topic: string, type: string, data: object): unknown } | null} [deps.events]
   * @param {() => Date} [deps.now]
   */
  constructor({
    repository,
    sessions,
    challenges,
    roomCodes,
    events = null,
    now = () => new Date(),
    peerCodes = new PeerCodeStore(now),
  }) {
    this.#repository = repository;
    this.#sessions = sessions;
    this.#challenges = challenges;
    this.#roomCodes = roomCodes;
    this.#peerCodes = peerCodes;
    this.#events = events;
    this.#now = now;
  }

  /**
   * The code this student's phone broadcasts now, so that classmates' phones can confirm it.
   * Pre: like report(), the student's own scan in this open session was just accepted.
   * @param {string} sessionId
   * @param {string} studentId
   * @returns {Promise<{code: string, broadcastMs: number}>}
   */
  async issuePeerCode(sessionId, studentId) {
    const session = await this.#sessions.getSession(sessionId);
    ProximityService.assertUsesBluetooth(session);
    if (!session.security.bluetoothPeers) throw new InvalidStateError('Kjo seancë nuk përdor Bluetooth mes studentëve.');
    this.#assertJustScanned(session, await this.#repository.findBySessionAndStudent(sessionId, studentId));
    return { code: this.#peerCodes.issue(sessionId, studentId), broadcastMs: PeerCodeStore.BROADCAST_MS };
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
    this.#keep(record, evidence);
    if (session.security.bluetoothPeers) this.#link(sessionId, studentId, readings);
    if (evidence.otherRoom) await this.#sendToReview(record);
    this.#publish(record); // the professor's page loads the evidence
  }

  /**
   * For the professor of the session. Computed when asked, because a later scan can connect an earlier student.
   * @returns {Promise<{studentId: string, level: string, signalDbm: number | null, otherRoom: boolean,
   *   classmates: number, reportedAt: Date | null}[]>} only students whose phone reported, or was heard by enough
   *   classmates (`classmates` = how many, for level CLASSMATES)
   * @throws NotFoundError, ForbiddenError
   */
  async getEvidence(sessionId, professorId) {
    await this.#sessions.getOwnSession(sessionId, professorId);
    // Evidence belongs to one scan: when the record was deleted and made again, the old one is not shown.
    const recordIds = new Map((await this.#repository.findBySession(sessionId)).map((r) => [r.studentId, r.id]));
    const reports = new Map(
      [...(this.#reports.get(sessionId) ?? [])].filter(([id, { recordId }]) => recordIds.get(id) === recordId),
    );
    const nearLaptop = [...reports].filter(([, { evidence }]) => evidence.level !== ProximityLevel.NONE).map(([id]) => id);
    const connected = this.#links.get(sessionId)?.connected(nearLaptop) ?? new Map();
    const studentIds = new Set([...reports.keys(), ...connected.keys()]);
    return [...studentIds].filter((id) => recordIds.has(id)).map((studentId) => {
      const { evidence, reportedAt = null } = reports.get(studentId) ?? {};
      const classmates = connected.get(studentId) ?? 0;
      return {
        studentId,
        level: classmates ? ProximityLevel.CLASSMATES : evidence.level,
        signalDbm: evidence?.signalDbm ?? null,
        otherRoom: evidence?.otherRoom ?? false,
        classmates,
        reportedAt,
      };
    });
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

  #keep({ id: recordId, sessionId, studentId }, evidence) {
    const now = this.#now();
    for (const [id, students] of this.#reports) {
      if ([...students.values()].every(({ reportedAt }) => now - reportedAt > KEEP_MS)) {
        this.#reports.delete(id);
        this.#links.delete(id);
      }
    }
    const students = this.#reports.get(sessionId) ?? new Map();
    const before = students.get(studentId);
    const sameScan = before?.recordId === recordId;
    if (before && !sameScan) this.#links.get(sessionId)?.forget(studentId);
    if (!sameScan || evidence.isStrongerThan(before.evidence)) {
      students.set(studentId, { evidence, recordId, reportedAt: now });
    }
    this.#reports.set(sessionId, students);
  }

  /** Remembers the classmates this phone heard well enough. */
  #link(sessionId, studentId, readings) {
    const links = this.#links.get(sessionId) ?? new ClassmateLinks();
    const signals = ProximityEvidence.medians(readings, (code) => this.#peerCodes.studentOf(code, sessionId));
    for (const [classmate, signal] of signals) {
      if (signal >= ProximityEvidence.WEAK_DBM) links.add(studentId, classmate);
    }
    this.#links.set(sessionId, links);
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
