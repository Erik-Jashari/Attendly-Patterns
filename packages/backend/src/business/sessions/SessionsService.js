import { randomInt } from 'node:crypto';
import {
  AbsenceLimitType,
  DEFAULT_SECURITY_LEVEL,
  SECOND_CHECK_MINUTES,
  ScanCode,
  ScanRejectMessages,
  ScanRejectReason,
  SessionEventType,
  SessionStatus,
  UserRole,
  professorName,
  sessionTopic,
} from '@attendly/shared';
import {
  ForbiddenError,
  InvalidInputError,
  InvalidStateError,
  NotFoundError,
} from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { ClassSession } from './ClassSession.js';
import { CourseTeaching } from './CourseTeaching.js';
import { InvalidTokenError } from './InvalidTokenError.js';
import { ISessionsService } from './ISessionsService.js';
import { LessonClashRules } from './LessonClashRules.js';
import { QrToken } from './QrToken.js';
import { sessionLesson, slotLesson } from './lesson-records.js';
import { SecurityPolicyFactory } from './SecurityPolicyFactory.js';
import { TimetableSessionFactory } from './TimetableSessionFactory.js';
import { TimetableUpdater } from './TimetableUpdater.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const MAX_OWN_ABSENCES = 100; // like the course's own limit

/**
 * Applies the rules of the sessions module. Knows nothing about HTTP or Prisma: it talks to
 * SessionsRepository and throws DomainErrors. Which moves a session allows (open, close, cancel,
 * extend) is decided by its State object (ClassSession.state); this class saves the move with a
 * compare-and-set and tells the observers. Session state lives only in the database, so nothing
 * is lost when the server restarts.
 */
export class SessionsService extends ISessionsService {
  /** Extra seconds a token is still accepted after it expires (network delay of a last-second scan). */
  static GRACE_SECONDS = 3;
  static MIN_EXTEND_MINUTES = 5;
  static MAX_EXTEND_MINUTES = 120;

  #repository;
  #tokenFactory;
  /** Keeps the sessions equal to the weekly timetable. */
  #timetable;
  #policyFactory;
  #clashRules = new LessonClashRules();
  #audit;
  #now;
  #random;
  /** The code lookup in progress per session id, shared by everyone who asks at the same moment. */
  #pendingTokens = new Map();
  /** Live events for the professor's open pages (EventHub); null = nobody listens. */
  #events;
  /** Observers (re-registered by app.js at every start). */
  #closedListeners = [];
  #cancelledListeners = [];
  #movedListeners = [];

  /**
   * @param {object} deps
   * @param {import('../../data/sessions/SessionsRepository.js').SessionsRepository} deps.repository
   * @param {import('./QrTokenFactory.js').QrTokenFactory} deps.tokenFactory
   * @param {TimetableSessionFactory} [deps.sessionFactory]
   * @param {SecurityPolicyFactory} [deps.policyFactory]
   * @param {import('../audit/AuditService.js').AuditService | null} [deps.audit]
   * @param {{ publish(topic: string, type: string, data: object): unknown } | null} [deps.events]
   *   publisher of live events (EventHub in app.js)
   * @param {() => Date} [deps.now] clock, replaceable in tests
   * @param {(min: number, max: number) => number} [deps.random] picks the moment of the second
   *   check, replaceable in tests
   */
  constructor({
    repository,
    tokenFactory,
    sessionFactory = new TimetableSessionFactory(),
    policyFactory = new SecurityPolicyFactory(),
    audit = null,
    events = null,
    now = () => new Date(),
    random = randomInt,
  }) {
    super();
    this.#repository = repository;
    this.#tokenFactory = tokenFactory;
    this.#policyFactory = policyFactory;
    this.#audit = audit;
    this.#events = events;
    this.#now = now;
    this.#random = random;
    this.#timetable = new TimetableUpdater({ repository, factory: sessionFactory, clashRules: this.#clashRules, now });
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
    // The professor's scanning rules for the course as they are now; changing them later affects only later sessions.
    const security = await this.#policyFor(session);
    const changes = {
      openedAt: now,
      security,
      lateAfterMinutes: security.lateAfterMinutes,
      secondCheckAt: security.secondCheck ? this.#secondCheckTime(now, session.endTime) : null,
    };
    // Compare-and-set: if someone else opened it in the meantime, only one call wins.
    const opened = await this.#repository.updateStatusIf(sessionId, session.status, next, changes);
    if (!opened) throw new InvalidStateError('Seanca është hapur ose mbyllur tashmë.');

    const result = session.with({ status: next, ...changes });
    this.#publishState(result);
    await this.#createToken(result);
    return result;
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
    this.#publishState(result);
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
    const result = session.with({ endTime });
    this.#publishState(result);
    return result;
  }

  async getCurrentToken(sessionId, professorId = null) {
    const session = professorId ? await this.#loadOwnSession(sessionId, professorId) : await this.#loadSession(sessionId);
    if (!session.isOpen()) throw new InvalidStateError('Seanca nuk është e hapur.');

    // Two open screens asking at once must get the same code, or "two in a row" would fail.
    let pending = this.#pendingTokens.get(sessionId);
    if (!pending) {
      pending = this.#latestOrNewToken(session).finally(() => this.#pendingTokens.delete(sessionId));
      this.#pendingTokens.set(sessionId, pending);
    }
    return pending;
  }

  async validateToken(value) {
    // Every failure of a code throws the same error, so a forged token reveals nothing.
    // A value without a valid signature never reaches the database.
    const codes = ScanCode.split(value);
    if (codes.length < 1 || codes.length > 2 || !codes.every((code) => this.#tokenFactory.isAuthentic(code))) {
      throw new InvalidTokenError();
    }
    const rows = [];
    for (const code of codes) {
      const row = await this.#repository.findTokenByValue(code);
      if (!row) throw new InvalidTokenError();
      rows.push(row);
    }
    rows.sort((a, b) => a.createdAt - b.createdAt);

    // The newest code must still be valid; an older one only shows that the phone saw the screen before.
    const newest = rows.at(-1);
    const session = ClassSession.fromRecord(newest.session);
    const now = this.#now();
    if (!QrToken.fromRecord(newest).isValidAt(now, SessionsService.GRACE_SECONDS) || !session.isOpen()) {
      throw new InvalidTokenError();
    }
    if (session.security?.twoCodes && !SessionsService.#inARow(rows)) throw new InvalidTokenError();
    // Marked students still scan during the second check and on the way out; attendance refuses new ones.
    const repeatScans = session.security?.checkOut || session.isSecondCheckRunning(now);
    if (!session.isScanWindowOpen(now) && !repeatScans) {
      throw new InvalidTokenError(ScanRejectMessages[ScanRejectReason.SCAN_CLOSED], ScanRejectReason.SCAN_CLOSED);
    }
    return session;
  }

  // ---------- second check ----------

  async startSecondCheck(sessionId, professorId) {
    const session = await this.#loadOwnSession(sessionId, professorId);
    if (!session.isOpen()) throw new InvalidStateError('Seanca nuk është e hapur.');
    if (!session.security?.secondCheck) {
      throw new InvalidStateError('Kontrolli i dytë nuk është i ndezur për këtë seancë.');
    }
    const now = this.#now();
    if (session.secondCheckAt && session.secondCheckAt <= now) {
      throw new InvalidStateError('Kontrolli i dytë ka filluar tashmë.');
    }
    const changed = await this.#repository.updateIf(sessionId, session.status, { secondCheckAt: now });
    if (!changed) throw new InvalidStateError('Seanca ndryshoi ndërkohë. Rifreskoni faqen.');
    await this.#record({ id: professorId }, AuditAction.SECOND_CHECK_STARTED, sessionId, {});
    const result = session.with({ secondCheckAt: now });
    this.#publishState(result);
    return result;
  }

  async getSecondCheck(sessionId, professorId) {
    await this.#loadOwnSession(sessionId, professorId);
    const rows = await this.#repository.findSecondChecks(sessionId);
    return { studentIds: rows.map((row) => row.studentId) };
  }

  async confirmSecondCheck(sessionId, studentId) {
    const session = await this.#loadSession(sessionId);
    if (!session.isOpen() || !session.isSecondCheckRunning(this.#now())) return false;
    await this.#repository.saveSecondCheck(sessionId, studentId);
    this.#publish(sessionId, SessionEventType.SECOND_CHECK, { studentId });
    return true;
  }

  // ---------- scanning rules of a course ----------

  async getCourseSecurities(professorId) {
    const courses = await this.#repository.findTaughtCourses(professorId);
    return courses.map((course) => ({
      courseId: course.id,
      courseCode: course.code,
      courseName: course.name,
      level: course.security?.level ?? DEFAULT_SECURITY_LEVEL,
      overrides: course.security?.overrides ?? {},
      lateAfterMinutes: course.lateAfterMinutes,
      locationRequired: course.requireLocation,
      maxAbsences: course.maxAbsences,
      absenceLimit: course.security?.absenceLimit ?? AbsenceLimitType.COURSE,
      ownMaxAbsences: course.security?.ownMaxAbsences ?? null,
    }));
  }

  async saveCourseSecurity(actor, courseId, { level, overrides = {}, absenceLimit, ownMaxAbsences = null }) {
    const course = await this.#repository.findCourseSecurity(courseId, actor.id);
    if (!course) throw new NotFoundError('Lënda nuk u gjet.');
    if (actor.role !== UserRole.ADMIN && !course.professors.some((p) => p.id === actor.id)) {
      throw new ForbiddenError('Nuk e jepni këtë lëndë.');
    }
    const clean = this.#policyFactory.cleanOverrides(level, overrides);
    if (course.requireLocation) delete clean.location; // the admin's rule; nothing to save
    const limit = absenceLimitFields(absenceLimit, ownMaxAbsences);
    // Each professor has their own rules; what an admin saves goes to every professor of the course.
    const professorIds = actor.role === UserRole.ADMIN ? course.professors.map((p) => p.id) : [actor.id];
    await this.#repository.saveCourseSecurity(courseId, professorIds, level, clean, limit);
    await this.#record(actor, AuditAction.SECURITY_SAVED, courseId, { course: course.code, level, ...clean, ...limit }, 'Course');
    return { courseId, level, overrides: clean, ...limit };
  }

  // ---------- lists ----------

  async getSessionsForProfessor(professorId, date) {
    if (!professorId) throw new InvalidInputError('Mungon profesori.');
    if (!isValidDate(date)) throw new InvalidInputError('Data nuk është e vlefshme.');
    const sessions = (await this.#repository.findByProfessorAndDate(professorId, date)).map((row) => ClassSession.fromRecord(row));
    return Promise.all(
      sessions.map(async (session) => {
        const groupIds = session.groups.map((group) => group.id);
        return session.with({ enrolledCount: await this.#repository.countStudents(session.courseId, groupIds) });
      }),
    );
  }

  async listSessions({ courseId, from, to }) {
    if (!isValidDate(from) || !isValidDate(to)) throw new InvalidInputError('Data nuk është e vlefshme.');
    if (to < from) throw new InvalidInputError('Data "deri" duhet të jetë pas datës "nga".');
    if (to - from > 366 * DAY_MS) throw new InvalidInputError('Zgjidhni një periudhë deri në një vit.');
    const rows = await this.#repository.findBetween({ courseId, from, to });
    return rows.map((row) => ClassSession.fromRecord(row));
  }

  async createSession(actor, { courseId, professorId, roomId, date, startTime, endTime, groupIds }) {
    const day = parseDay(date);
    checkTimes(startTime, endTime);
    const course = await this.#loadCourseFor(courseId, professorId);
    await this.#loadRoom(roomId);
    const groups = chosenGroups(course, groupIds);
    const start = TimetableSessionFactory.at(day, startTime);
    const end = TimetableSessionFactory.at(day, endTime);
    if (end <= this.#now()) throw new InvalidInputError('Seanca duhet të mbarojë në të ardhmen.');

    const others = (await this.#repository.findActiveOnDate(day)).map(sessionLesson);
    const lesson = { courseId, professorId, roomId, start: start.getTime(), end: end.getTime(), groups };
    const { same, added } = this.#fitIn(lesson, others);
    const details = { course: course.code, date, startTime, endTime, groups: added.map((g) => g.name) };
    if (same) {
      await this.#repository.addSessionGroups(same.id, added.map((g) => g.id));
      await this.#record(actor, AuditAction.SESSION_GROUPS_ADDED, same.id, details);
      return this.#loadSession(same.id);
    }
    const row = await this.#repository.createSession({
      courseId,
      professorId,
      roomId,
      date: day,
      startTime: start,
      endTime: end,
      lateAfterMinutes: course.lateAfterMinutes,
      groupIds: added.map((g) => g.id),
    });
    await this.#record(actor, AuditAction.SESSION_CREATED, row.id, details);
    return ClassSession.fromRecord(row);
  }

  // ---------- timetable ----------

  async listTimetable(semesterId) {
    if (!semesterId) throw new InvalidInputError('Zgjidhni semestrin.');
    const rows = await this.#repository.findSlots(semesterId);
    return rows.map((row) => this.#slotView(row));
  }

  async saveTimetableSlot(actor, slotId, semesterId, data) {
    const { courseId, professorId, roomId, weekday, startTime, endTime } = data;
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
      throw new InvalidInputError('Dita e javës duhet të jetë 1 (e hënë) deri 7 (e diel).');
    }
    checkTimes(startTime, endTime);
    const existing = slotId ? await this.#repository.findSlot(slotId) : null;
    if (slotId && !existing) throw new NotFoundError('Ora e orarit nuk u gjet.');
    const semester = await this.#loadSemester(existing?.semesterId ?? semesterId);

    const course = await this.#loadCourseFor(courseId, professorId);
    if (course.semesterId !== semester.id) {
      throw new InvalidInputError(`Lënda ${course.code} nuk është në këtë semestër.`);
    }
    const room = await this.#loadRoom(roomId);
    const groups = chosenGroups(course, data.groupIds);
    // A lesson moved for the rest of the semester has left its normal time; its sessions are compared below.
    const others = (await this.#repository.findSlotsOnWeekday(semester.id, weekday))
      .filter((other) => other.id !== slotId && !TimetableSessionFactory.isMovedForGood(other))
      .map(slotLesson);
    const [start, end] = [startTime, endTime].map((time) => TimetableSessionFactory.minutes(time));
    // Only a new lesson joins an existing one; changing a lesson into another one is a clash.
    const { same, added } = this.#fitIn({ courseId, professorId, roomId, start, end, groups }, others, { join: !slotId });

    const fields = { courseId, professorId, roomId, weekday, startTime, endTime };
    const allGroups = [...(same?.groups ?? []), ...added];
    const groupIds = allGroups.map((g) => g.id);
    const changedId = slotId ?? same?.id;
    const before = existing ?? (same && (await this.#repository.findSlot(same.id)));
    // A new normal time takes over from a move that has no end; temporary moves stay.
    const thisWeek = this.#timetable.thisMonday();
    const endsMoves = Boolean(before) && !TimetableSessionFactory.isSameTime(before, fields);
    const moves = (before?.moves ?? []).filter((move) => !endsMoves || move.lastWeek);
    // First only compared, so that a clash saves nothing.
    const planned = { ...fields, id: changedId ?? 'new', course, room, moves, groups: allGroups.map((group) => ({ group })) };
    await this.#timetable.plan(semester, [planned]);

    if (endsMoves) await this.#repository.endOpenMoves(changedId, thisWeek, new Date(thisWeek.getTime() - WEEK_MS));
    const slot = changedId
      ? await this.#repository.updateSlot(changedId, { ...fields, groupIds })
      : await this.#repository.createSlot({ ...fields, groupIds, semesterId: semester.id });
    const sessions = await this.#timetable.apply(await this.#timetable.plan(semester, [slot]));
    const details = { course: course.code, ...fields, groups: slot.groups.map(({ group }) => group.name) };
    await this.#record(actor, AuditAction.TIMETABLE_SLOT_SAVED, slot.id, details);
    return { ...this.#slotView(slot), sessions };
  }

  async moveTimetableSlot(actor, slotId, { weekday, startTime, endTime, roomId, from, weeks = null }) {
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
      throw new InvalidInputError('Dita e javës duhet të jetë 1 (e hënë) deri 7 (e diel).');
    }
    checkTimes(startTime, endTime);
    if (weeks !== null && (!Number.isInteger(weeks) || weeks < 1)) {
      throw new InvalidInputError('Numri i javëve duhet të jetë së paku 1.');
    }
    const firstWeek = TimetableSessionFactory.mondayOf(parseDay(from));
    const lastWeek = weeks === null ? null : new Date(firstWeek.getTime() + (weeks - 1) * WEEK_MS);
    if (firstWeek < this.#timetable.thisMonday()) throw new InvalidInputError('Java e zgjedhur ka kaluar.');
    const slot = await this.#repository.findSlot(slotId);
    if (!slot) throw new NotFoundError('Ora e orarit nuk u gjet.');
    const semester = await this.#loadSemester(slot.semesterId);
    const room = await this.#loadRoom(roomId);

    const fields = { firstWeek, lastWeek, weekday, startTime, endTime, roomId };
    const moved = { ...slot, moves: [...(slot.moves ?? []), { ...fields, id: 'new', room }] };
    const plan = await this.#timetable.plan(semester, [moved], { weeks: { first: firstWeek, last: lastWeek } });
    if (plan.tooLate.length > 0) throw new InvalidInputError('Koha e re e javës së parë ka kaluar. Zgjidhni një kohë më të vonë.');
    const count = plan.update.length + plan.create.length;
    if (count === 0) {
      throw new InvalidStateError(
        'Nuk u zhvendos asnjë seancë: ora është tashmë në këtë kohë, ose seancat e kësaj periudhe kanë kaluar, janë anuluar a bien në pushim.',
      );
    }
    const old = TimetableSessionFactory.timeInWeek(slot, TimetableSessionFactory.mondayOf((plan.update[0] ?? plan.create[0]).date));
    const { id } = await this.#repository.createMove({ slotId, ...fields });
    const withMove = (session) => ({ ...session, moveId: session.moveId && id });
    await this.#timetable.apply({ ...plan, create: plan.create.map(withMove), update: plan.update.map(withMove) });

    const time = (lesson) => ({ weekday: lesson.weekday, startTime: lesson.startTime, endTime: lesson.endTime, roomName: lesson.room.name });
    const change = { from: time(old), to: time({ ...fields, room }) };
    await this.#record(actor, AuditAction.TIMETABLE_SLOT_MOVED, slotId, {
      course: slot.course.code,
      ...change,
      firstWeek: TimetableSessionFactory.dayKey(firstWeek),
      lastWeek: lastWeek && TimetableSessionFactory.dayKey(lastWeek),
      sessions: count,
    });
    await this.#notify(this.#movedListeners, 'onLessonMoved', {
      courseId: slot.courseId,
      courseCode: slot.course.code,
      professorId: slot.professorId,
      groupIds: slot.groups.map(({ group }) => group.id),
      ...change,
      firstWeek,
      lastWeek,
    });
    return { ...this.#slotView(await this.#repository.findSlot(slotId)), movedSessions: count, onHolidays: plan.remove.length };
  }

  async deleteTimetableSlot(actor, slotId) {
    const slot = await this.#repository.findSlot(slotId);
    if (!slot) throw new NotFoundError('Ora e orarit nuk u gjet.');
    const removedSessions = await this.#repository.deleteScheduledOfSlot(slotId, this.#today());
    await this.#repository.deleteSlot(slotId); // past sessions keep existing (timetableSlotId → null)
    await this.#record(actor, AuditAction.TIMETABLE_SLOT_DELETED, slotId, { course: slot.course.code, removedSessions });
    return { removedSessions };
  }

  async checkSemesterCalendar(semester) {
    await this.#timetable.plan(semester, await this.#repository.findSlots(semester.id), { keepExisting: true });
  }

  async updateSemesterSessions(actor, semesterId) {
    const semester = await this.#loadSemester(semesterId);
    const slots = await this.#repository.findSlots(semesterId);
    const { created, removed } = await this.#timetable.apply(await this.#timetable.plan(semester, slots, { keepExisting: true }));
    if (created + removed > 0) {
      const details = { semester: semester.name, created, removed };
      await this.#record(actor, AuditAction.TIMETABLE_GENERATED, semesterId, details, 'Semester');
    }
    return { created, removed };
  }

  async getTeaching(courseId) {
    const teaching = await this.#repository.findTeaching(courseId);
    if (!teaching) throw new NotFoundError('Lënda nuk u gjet.');
    return new CourseTeaching(teaching);
  }

  // ---------- observers ----------

  addSessionClosedListener(listener) {
    this.#addListener(this.#closedListeners, listener, 'onSessionClosed');
  }

  addSessionCancelledListener(listener) {
    this.#addListener(this.#cancelledListeners, listener, 'onSessionCancelled');
  }

  addLessonMovedListener(listener) {
    this.#addListener(this.#movedListeners, listener, 'onLessonMoved');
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

  async #latestOrNewToken(session) {
    // Rotation uses grace 0: the new code is shown as soon as the old one expires.
    const latest = await this.#repository.findLatestToken(session.id);
    if (latest) {
      const token = QrToken.fromRecord(latest, { pair: session.security?.twoCodes });
      if (token.isValidAt(this.#now(), 0)) return token;
    }
    return this.#createToken(session);
  }

  /**
   * Creates, saves and publishes the next code of an open session. Old codes are kept (not
   * deleted): a scan of the previous one is still accepted during the grace.
   */
  async #createToken({ id, security }) {
    const token = this.#tokenFactory.create(id, security?.codeSeconds);
    const saved = await this.#repository.saveToken(id, token.value, token.createdAt, token.lifetime);
    const current = QrToken.fromRecord(saved, { pair: security?.twoCodes });
    this.#publish(id, SessionEventType.TOKEN, {
      value: current.qrText(),
      expiresAt: current.expiresAt(),
      seconds: current.lifetime,
    });
    return current;
  }

  /** Two different codes of one session, the second made right after the first expired. */
  static #inARow(rows) {
    if (rows.length !== 2) return false;
    const [first, second] = rows.map((row) => QrToken.fromRecord(row));
    const gap = second.createdAt.getTime() - first.expiresAt().getTime();
    return first.sessionId === second.sessionId && gap >= 0 && gap <= first.lifetime * 1000;
  }

  /** The settings the session runs with, from what the professor chose for the course. */
  async #policyFor(session) {
    const course = await this.#repository.findCourseSecurity(session.courseId, session.professorId);
    return this.#policyFactory.create(course?.security ?? {}, {
      lateAfterMinutes: session.lateAfterMinutes,
      requireLocation: course?.requireLocation ?? false,
    });
  }

  /** A random moment in the middle of what is left of the lesson; null if too little is left. */
  #secondCheckTime(now, endTime) {
    const check = SECOND_CHECK_MINUTES * 60_000;
    const left = endTime.getTime() - now.getTime();
    if (left < 3 * check) return null;
    const earliest = Math.floor(left * 0.35);
    const latest = Math.floor(Math.min(left * 0.85, left - check));
    return new Date(now.getTime() + this.#random(earliest, latest));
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

  /**
   * Finds the place of a lesson among the others of its day: its own, or in the same lesson that is already there.
   * @param {import('./LessonClashRules.js').Lesson} lesson
   * @param {import('./LessonClashRules.js').Lesson[]} others
   * @returns {{same: object | null, added: {id: string, name: string}[]}} the lesson to join, and the groups it lacks
   * @throws InvalidStateError (a clash, or nothing to add to the lesson that is already there)
   */
  #fitIn(lesson, others, { join = true } = {}) {
    const same = join ? this.#clashRules.findSame(lesson, others) : null;
    const added = lesson.groups.filter((group) => !same?.groups.some((g) => g.id === group.id));
    if (same && (same.wholeCourse || added.length === 0)) throw new InvalidStateError('Kjo orë ekziston tashmë.');
    this.#clashRules.check({ ...lesson, groups: added }, others.filter((other) => other !== same));
    return { same, added };
  }

  /** A slot record as the admin page shows it, with the moves that still have sessions. */
  #slotView(slot) {
    const thisWeek = this.#timetable.thisMonday();
    const moves = (slot.moves ?? []).filter((move) => move._count.sessions > 0 && (!move.lastWeek || move.lastWeek >= thisWeek));
    return slotView(slot, moves);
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
      this.#publishState(session.with({ status: SessionStatus.CLOSED }));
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

  /** @param {ClassSession} session */
  #publishState({ id, status, endTime, secondCheckAt }) {
    this.#publish(id, SessionEventType.STATE, { status, endTime, secondCheckAt });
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

  #record(actor, action, entityId, details, entityType = null) {
    return this.#audit?.record({
      action,
      actorId: actor.id,
      entityType: entityType ?? (action.startsWith('session.timetable') ? 'TimetableSlot' : 'ClassSession'),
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

/**
 * The chosen groups of a lesson; every one must take the course.
 * None is only for a course that is not assigned to groups: the lesson is for the whole course.
 * @returns {{id: string, name: string}[]} @throws InvalidInputError
 */
function chosenGroups(course, groupIds = []) {
  const ofCourse = course.groups.map(({ group }) => group);
  if (groupIds.some((id) => !ofCourse.some((group) => group.id === id))) {
    throw new InvalidInputError(`Jo të gjitha grupet e zgjedhura e kanë lëndën ${course.code}.`);
  }
  if (groupIds.length === 0 && ofCourse.length > 0) {
    throw new InvalidInputError(`Zgjidhni së paku një grup për lëndën ${course.code}.`);
  }
  return ofCourse.filter((group) => groupIds.includes(group.id));
}

/** What a professor chose as absence limit of a course; nothing chosen changes nothing. @throws InvalidInputError */
function absenceLimitFields(absenceLimit, ownMaxAbsences) {
  if (absenceLimit === undefined) return {};
  if (!Object.values(AbsenceLimitType).includes(absenceLimit)) throw new InvalidInputError('Limiti i mungesave nuk është i vlefshëm.');
  if (absenceLimit !== AbsenceLimitType.OWN) return { absenceLimit, ownMaxAbsences: null };
  if (!Number.isInteger(ownMaxAbsences) || ownMaxAbsences < 0 || ownMaxAbsences > MAX_OWN_ABSENCES) {
    throw new InvalidInputError(`Limiti juaj i mungesave duhet të jetë 0–${MAX_OWN_ABSENCES}.`);
  }
  return { absenceLimit, ownMaxAbsences };
}

function slotView(slot, moves) {
  const { professor } = slot;
  return {
    id: slot.id,
    semesterId: slot.semesterId,
    courseId: slot.courseId,
    courseCode: slot.course.code,
    courseName: slot.course.name,
    professorId: slot.professorId,
    professorName: professorName(professor),
    roomId: slot.roomId,
    roomName: slot.room.name,
    locationId: slot.room.location?.id ?? null,
    locationName: slot.room.location?.name ?? null,
    groups: slot.groups.map(({ group }) => ({ id: group.id, name: group.name })),
    weekday: slot.weekday,
    startTime: slot.startTime,
    endTime: slot.endTime,
    moves: moves.map(({ id, firstWeek, lastWeek, weekday, startTime, endTime, room }) => ({
      id,
      firstWeek,
      lastWeek,
      weekday,
      startTime,
      endTime,
      roomName: room.name,
    })),
  };
}
