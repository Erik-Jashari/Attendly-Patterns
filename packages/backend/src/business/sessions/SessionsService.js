import { SessionEventType, SessionStatus, UserRole, sessionTopic } from '@attendly/shared';
import {
  ForbiddenError,
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { ClassSession } from './ClassSession.js';
import { InvalidTokenError } from './InvalidTokenError.js';
import { ISessionsService } from './ISessionsService.js';
import { QrToken } from './QrToken.js';
import { TimetableSessionFactory } from './TimetableSessionFactory.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Applies the rules of the sessions module. Knows nothing about HTTP or Prisma: it talks to
 * SessionsRepository and throws DomainErrors. Which moves a session allows (open, close, cancel,
 * extend) is decided by its State object (ClassSession.state); this class saves the move with a
 * compare-and-set and tells the observers. Session state lives only in the database, so nothing
 * is lost when the server restarts.
 */
export class SessionsService extends ISessionsService {
  /** Extra seconds a token is still accepted after it expires (network delay of a last-second scan). */
  static GRACE_SECONDS = 5;
  static MIN_EXTEND_MINUTES = 5;
  static MAX_EXTEND_MINUTES = 120;

  #repository;
  #tokenFactory;
  #sessionFactory;
  #audit;
  #now;
  /** Live events for the professor's open pages (EventHub); null = nobody listens. */
  #events;
  /** Observers (re-registered by app.js at every start). */
  #closedListeners = [];
  #cancelledListeners = [];

  /**
   * @param {object} deps
   * @param {import('../../data/sessions/SessionsRepository.js').SessionsRepository} deps.repository
   * @param {import('./QrTokenFactory.js').QrTokenFactory} deps.tokenFactory
   * @param {TimetableSessionFactory} [deps.sessionFactory]
   * @param {import('../audit/AuditService.js').AuditService | null} [deps.audit]
   * @param {{ publish(topic: string, type: string, data: object): unknown } | null} [deps.events]
   *   publisher of live events (EventHub in app.js)
   * @param {() => Date} [deps.now] clock, replaceable in tests
   */
  constructor({
    repository,
    tokenFactory,
    sessionFactory = new TimetableSessionFactory(),
    audit = null,
    events = null,
    now = () => new Date(),
  }) {
    super();
    this.#repository = repository;
    this.#tokenFactory = tokenFactory;
    this.#sessionFactory = sessionFactory;
    this.#audit = audit;
    this.#events = events;
    this.#now = now;
  }

  // ---------- one session ----------

  async getSession(sessionId) {
    return this.#loadSession(sessionId);
  }

  async getOwnSession(sessionId, professorId) {
    return this.#loadOwnSession(sessionId, professorId);
  }

  async openSession(sessionId, professorId) {
    const session = await this.#loadOwnSession(sessionId, professorId);
    const now = this.#now();
    const next = session.state.open(session, now);
    // Compare-and-set: if someone else opened it in the meantime, only one call wins.
    const opened = await this.#repository.updateStatusIf(sessionId, session.status, next, { openedAt: now });
    if (!opened) throw new InvalidStateError('Seanca është hapur ose mbyllur tashmë.');

    const token = this.#tokenFactory.create(sessionId);
    await this.#repository.saveToken(sessionId, token.value, token.createdAt, token.lifetime);
    this.#publish(sessionId, SessionEventType.STATE, { status: next, endTime: session.endTime });
    this.#publishToken(token);
    return session.with({ status: next, openedAt: now });
  }

  async closeSession(sessionId, professorId) {
    const session = await this.#loadOwnSession(sessionId, professorId);
    session.state.close(session); // throws if the session is not OPEN
    // false means SessionScheduler closed it in the meantime and already notified the
    // listeners. The postcondition (CLOSED, notified once) holds, so this is not an error.
    await this.#closeAndNotify(session);
  }

  async cancelSession(sessionId, actor, reason) {
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length < 3 || text.length > 300) {
      throw new InvalidInputError('Shkruani arsyen e anulimit (3–300 shkronja).');
    }
    const session = await this.#loadSession(sessionId);
    if (actor.role !== UserRole.ADMIN && !session.isConductedBy(actor.id)) {
      throw new ForbiddenError('Nuk jeni profesori i kësaj seance.');
    }
    const next = session.state.cancel(session);
    const cancelled = await this.#repository.updateStatusIf(sessionId, session.status, next, { cancelReason: text });
    if (!cancelled) throw new InvalidStateError('Seanca ndryshoi ndërkohë. Rifreskoni faqen.');

    const result = session.with({ status: next, cancelReason: text });
    await this.#record(actor, AuditAction.SESSION_CANCELLED, sessionId, { reason: text });
    this.#publish(sessionId, SessionEventType.STATE, { status: next, endTime: session.endTime });
    await this.#notify(this.#cancelledListeners, 'onSessionCancelled', result);
    return result;
  }

  async extendSession(sessionId, professorId, minutes) {
    const { MIN_EXTEND_MINUTES: min, MAX_EXTEND_MINUTES: max } = SessionsService;
    if (!Number.isInteger(minutes) || minutes < min || minutes > max) {
      throw new InvalidInputError(`Seanca zgjatet me ${min}–${max} minuta.`);
    }
    const session = await this.#loadOwnSession(sessionId, professorId);
    session.state.extend(session); // throws if CLOSED or CANCELLED
    const endTime = new Date(session.endTime.getTime() + minutes * 60_000);
    const changed = await this.#repository.updateIf(sessionId, session.status, { endTime });
    if (!changed) throw new InvalidStateError('Seanca ndryshoi ndërkohë. Rifreskoni faqen.');
    await this.#record({ id: professorId }, AuditAction.SESSION_EXTENDED, sessionId, { minutes });
    this.#publish(sessionId, SessionEventType.STATE, { status: session.status, endTime });
    return session.with({ endTime });
  }

  async getCurrentToken(sessionId, professorId = null) {
    const session = professorId ? await this.#loadOwnSession(sessionId, professorId) : await this.#loadSession(sessionId);
    if (!session.isOpen()) throw new InvalidStateError('Seanca nuk është e hapur.');

    // Rotation uses grace 0: the new code is shown as soon as the old one expires.
    const latest = await this.#repository.findLatestToken(sessionId);
    if (latest) {
      const token = QrToken.fromRecord(latest);
      if (token.isValidAt(this.#now(), 0)) return token;
    }
    // Old tokens are kept (not deleted): a scan of the previous code is still accepted during the grace.
    const token = this.#tokenFactory.create(sessionId);
    const saved = await this.#repository.saveToken(sessionId, token.value, token.createdAt, token.lifetime);
    const current = QrToken.fromRecord(saved);
    this.#publishToken(current);
    return current;
  }

  async validateToken(value) {
    // Every failure throws the same error, so a forged token reveals nothing.
    // A value without a valid signature never reaches the database.
    if (!this.#tokenFactory.isAuthentic(value)) throw new InvalidTokenError();
    const row = await this.#repository.findTokenByValue(value);
    if (!row) throw new InvalidTokenError();

    const token = QrToken.fromRecord(row);
    const session = ClassSession.fromRecord(row.session);
    if (!token.isValidAt(this.#now(), SessionsService.GRACE_SECONDS) || !session.isOpen()) {
      throw new InvalidTokenError();
    }
    return session;
  }

  // ---------- lists ----------

  async getSessionsForProfessor(professorId, date) {
    if (!professorId) throw new InvalidInputError('Mungon profesori.');
    if (!isValidDate(date)) throw new InvalidInputError('Data nuk është e vlefshme.');
    const rows = await this.#repository.findByProfessorAndDate(professorId, date);
    return rows.map((row) => ClassSession.fromRecord(row));
  }

  async listSessions({ courseId, from, to }) {
    if (!isValidDate(from) || !isValidDate(to)) throw new InvalidInputError('Data nuk është e vlefshme.');
    if (to < from) throw new InvalidInputError('Data "deri" duhet të jetë pas datës "nga".');
    if (to - from > 366 * DAY_MS) throw new InvalidInputError('Zgjidhni një periudhë deri në një vit.');
    const rows = await this.#repository.findBetween({ courseId, from, to });
    return rows.map((row) => ClassSession.fromRecord(row));
  }

  async createSession(actor, { courseId, professorId, roomId, date, startTime, endTime }) {
    const day = parseDay(date);
    checkTimes(startTime, endTime);
    const course = await this.#loadCourseFor(courseId, professorId);
    await this.#loadRoom(roomId);
    const end = TimetableSessionFactory.at(day, endTime);
    if (end <= this.#now()) throw new InvalidInputError('Seanca duhet të mbarojë në të ardhmen.');

    const row = await this.#repository.createSession({
      courseId,
      professorId,
      roomId,
      date: day,
      startTime: TimetableSessionFactory.at(day, startTime),
      endTime: end,
      lateAfterMinutes: course.lateAfterMinutes,
    });
    await this.#record(actor, AuditAction.SESSION_CREATED, row.id, { course: course.code, date, startTime, endTime });
    return ClassSession.fromRecord(row);
  }

  // ---------- timetable ----------

  async listTimetable(semesterId) {
    if (!semesterId) throw new InvalidInputError('Zgjidhni semestrin.');
    const rows = await this.#repository.findSlots(semesterId);
    return rows.map(slotView);
  }

  async saveTimetableSlot(actor, slotId, semesterId, data) {
    const { courseId, professorId, roomId, weekday, startTime, endTime } = data;
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
      throw new InvalidInputError('Dita e javës duhet të jetë 1 (e hënë) deri 7 (e diel).');
    }
    checkTimes(startTime, endTime);
    const existing = slotId ? await this.#repository.findSlot(slotId) : null;
    if (slotId && !existing) throw new NotFoundError('Ora e orarit nuk u gjet.');
    const semester = slotId ? { id: existing.semesterId } : await this.#loadSemester(semesterId);

    const course = await this.#loadCourseFor(courseId, professorId);
    if (course.semesterId !== semester.id) {
      throw new InvalidInputError(`Lënda ${course.code} nuk është në këtë semestër.`);
    }
    await this.#loadRoom(roomId);
    await this.#checkOverlap(semester.id, slotId, { professorId, roomId, weekday, startTime, endTime });

    const fields = { courseId, professorId, roomId, weekday, startTime, endTime };
    const slot = slotId
      ? await this.#repository.updateSlot(slotId, fields)
      : await this.#repository.createSlot({ ...fields, semesterId: semester.id });
    // A changed slot: its future sessions that were already generated move with it.
    if (slotId) await this.#regenerateSlot(slot);
    await this.#record(actor, AuditAction.TIMETABLE_SLOT_SAVED, slot.id, { course: course.code, ...fields });
    return slotView(slot);
  }

  async deleteTimetableSlot(actor, slotId) {
    const slot = await this.#repository.findSlot(slotId);
    if (!slot) throw new NotFoundError('Ora e orarit nuk u gjet.');
    const removedSessions = await this.#repository.deleteScheduledOfSlot(slotId, this.#today());
    await this.#repository.deleteSlot(slotId); // past sessions keep existing (timetableSlotId → null)
    await this.#record(actor, AuditAction.TIMETABLE_SLOT_DELETED, slotId, { course: slot.course.code, removedSessions });
    return { removedSessions };
  }

  async generateFromTimetable(actor, semesterId) {
    const semester = await this.#loadSemester(semesterId);
    const slots = (await this.#repository.findSlots(semesterId)).map(slotData);
    const sessions = this.#sessionFactory.create(semester, slots, this.#today());
    const created = await this.#repository.createSessions(sessions);
    const result = { created, skipped: sessions.length - created };
    await this.#record(actor, AuditAction.TIMETABLE_GENERATED, semesterId, { semester: semester.name, ...result });
    return result;
  }

  // ---------- observers ----------

  addSessionClosedListener(listener) {
    this.#addListener(this.#closedListeners, listener, 'onSessionClosed');
  }

  addSessionCancelledListener(listener) {
    this.#addListener(this.#cancelledListeners, listener, 'onSessionCancelled');
  }

  /**
   * Closes every OPEN session whose endTime has passed. Called by SessionScheduler.
   * @param {Date} [now]
   * @returns {Promise<number>} how many sessions THIS call closed
   */
  async autoCloseExpired(now = this.#now()) {
    let count = 0;
    for (const row of await this.#repository.findOpen()) {
      const session = ClassSession.fromRecord(row);
      if (session.hasEnded(now) && (await this.#closeAndNotify(session))) count++;
    }
    return count;
  }

  // ---------- private ----------

  /** @returns {Promise<ClassSession>} @throws NotFoundError */
  async #loadSession(sessionId) {
    const row = await this.#repository.findById(sessionId);
    if (!row) throw new NotFoundError('Seanca nuk u gjet.');
    return ClassSession.fromRecord(row);
  }

  /** @throws NotFoundError, ForbiddenError (another professor's session) */
  async #loadOwnSession(sessionId, professorId) {
    const session = await this.#loadSession(sessionId);
    if (!session.isConductedBy(professorId)) throw new ForbiddenError('Nuk jeni profesori i kësaj seance.');
    return session;
  }

  /** The course, which the professor must teach. */
  async #loadCourseFor(courseId, professorId) {
    const course = await this.#repository.findCourse(courseId);
    if (!course) throw new NotFoundError('Lënda nuk u gjet.');
    if (!course.professors.some((p) => p.id === professorId)) {
      throw new InvalidInputError(`Profesori i zgjedhur nuk e jep lëndën ${course.code}.`);
    }
    return course;
  }

  async #loadRoom(roomId) {
    const room = await this.#repository.findRoom(roomId);
    if (!room) throw new NotFoundError('Salla nuk u gjet.');
    return room;
  }

  async #loadSemester(semesterId) {
    const semester = semesterId ? await this.#repository.findSemester(semesterId) : null;
    if (!semester) throw new NotFoundError('Semestri nuk u gjet.');
    return semester;
  }

  /** Refuses a slot that overlaps another slot in the same room, or of the same professor, on the same weekday. */
  async #checkOverlap(semesterId, slotId, { professorId, roomId, weekday, startTime, endTime }) {
    const start = TimetableSessionFactory.minutes(startTime);
    const end = TimetableSessionFactory.minutes(endTime);
    for (const other of await this.#repository.findSlotsOnWeekday(semesterId, weekday)) {
      if (other.id === slotId) continue;
      const overlaps =
        start < TimetableSessionFactory.minutes(other.endTime) && TimetableSessionFactory.minutes(other.startTime) < end;
      if (!overlaps) continue;
      const when = `${other.startTime}–${other.endTime} (${other.course.code})`;
      if (other.roomId === roomId) throw new InvalidStateError(`Salla ${other.room.name} është e zënë ${when}.`);
      if (other.professorId === professorId) throw new InvalidStateError(`Profesori ka orë tjetër ${when}.`);
    }
  }

  /** Replaces the future SCHEDULED sessions of a changed slot, if any had been generated. */
  async #regenerateSlot(slot) {
    const today = this.#today();
    const removed = await this.#repository.deleteScheduledOfSlot(slot.id, today);
    if (removed === 0) return;
    const semester = await this.#loadSemester(slot.semesterId);
    await this.#repository.createSessions(this.#sessionFactory.create(semester, [slotData(slot)], today));
  }

  /** Today's calendar day as UTC midnight (how @db.Date columns are stored). */
  #today() {
    const now = this.#now();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }

  /**
   * OPEN → CLOSED in one compare-and-set. Only the call that actually changed the row
   * notifies the listeners, so a manual close and the scheduler can never notify twice.
   * @returns {Promise<boolean>} true if this call closed the session
   */
  async #closeAndNotify(session) {
    const next = session.state.close(session);
    const closed = await this.#repository.updateStatusIf(session.id, session.status, next, { closedAt: this.#now() });
    if (closed) {
      this.#publish(session.id, SessionEventType.STATE, { status: SessionStatus.CLOSED, endTime: session.endTime });
      await this.#notify(this.#closedListeners, 'onSessionClosed', session.id);
    }
    return closed;
  }

  /** Live event for the session's open pages; a publisher failure never breaks the operation. */
  #publish(sessionId, type, data) {
    try {
      this.#events?.publish(sessionTopic(sessionId), type, data);
    } catch (err) {
      console.error('Session event publish failed:', err);
    }
  }

  /** @param {QrToken} token */
  #publishToken(token) {
    this.#publish(token.sessionId, SessionEventType.TOKEN, { value: token.value, expiresAt: token.expiresAt() });
  }

  #addListener(list, listener, method) {
    if (typeof listener?.[method] !== 'function') {
      throw new InvalidInputError(`Dëgjuesi duhet të ketë metodën ${method}.`);
    }
    // Registering the same listener twice must not notify it twice.
    if (!list.includes(listener)) list.push(listener);
  }

  /** Notifies listeners one by one. One failing listener is logged and does not stop the others. */
  async #notify(list, method, argument) {
    for (const listener of list) {
      try {
        await listener[method](argument);
      } catch (err) {
        console.error(`Session listener ${method} failed:`, err);
      }
    }
  }

  #record(actor, action, entityId, details) {
    return this.#audit?.record({
      action,
      actorId: actor.id,
      entityType: action.startsWith('session.timetable') ? 'TimetableSlot' : 'ClassSession',
      entityId,
      details,
      ip: actor.ip ?? null,
    });
  }
}

function isValidDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

/** "YYYY-MM-DD" → UTC midnight of that day. @throws InvalidInputError */
function parseDay(value) {
  const day = new Date(`${value}T00:00:00Z`);
  if (!ISO_DAY.test(value ?? '') || !isValidDate(day)) throw new InvalidInputError('Data nuk është e vlefshme.');
  return day;
}

/** Both "HH:MM", start before end. @throws InvalidInputError */
function checkTimes(startTime, endTime) {
  if (!TimetableSessionFactory.TIME.test(startTime ?? '') || !TimetableSessionFactory.TIME.test(endTime ?? '')) {
    throw new InvalidInputError('Ora duhet të jetë OO:MM.');
  }
  if (TimetableSessionFactory.minutes(endTime) <= TimetableSessionFactory.minutes(startTime)) {
    throw new InvalidInputError('Ora e mbarimit duhet të jetë pas orës së fillimit.');
  }
}

/** A slot record as TimetableSessionFactory needs it. */
function slotData(slot) {
  return {
    id: slot.id,
    courseId: slot.courseId,
    professorId: slot.professorId,
    roomId: slot.roomId,
    weekday: slot.weekday,
    startTime: slot.startTime,
    endTime: slot.endTime,
    lateAfterMinutes: slot.course.lateAfterMinutes,
  };
}

/** A slot record as the admin page shows it. */
function slotView(slot) {
  const { professor } = slot;
  return {
    id: slot.id,
    semesterId: slot.semesterId,
    courseId: slot.courseId,
    courseCode: slot.course.code,
    courseName: slot.course.name,
    professorId: slot.professorId,
    professorName: [professor.title, professor.firstName, professor.lastName].filter(Boolean).join(' '),
    roomId: slot.roomId,
    roomName: slot.room.name,
    weekday: slot.weekday,
    startTime: slot.startTime,
    endTime: slot.endTime,
  };
}
