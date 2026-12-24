import { SessionStatus } from '@attendly/shared';
import { sessionLesson, slotData, slotLesson } from './lesson-records.js';
import { TimetableSessionFactory } from './TimetableSessionFactory.js';

/**
 * @typedef {object} TimetablePlan what has to change so that the sessions follow the timetable
 * @property {import('./TimetableSessionFactory.js').NewSessionData[]} create
 * @property {(import('./TimetableSessionFactory.js').NewSessionData & {id: string})[]} update
 * @property {object[]} remove session records
 * @property {object[]} tooLate planned sessions whose new time has already passed; their session stays as it is
 */

/**
 * Keeps the sessions equal to the weekly timetable: works out what to create, change and delete.
 *
 * - A lesson takes place once in a week (Monday to Sunday), so a session is matched with its lesson by week.
 *   This is why a moved session never comes back a second time at its normal time.
 * - A session that was opened, closed or cancelled is never changed, and its week gets no other one.
 * - What is already over stays as it is, and nothing is created in the past.
 */
export class TimetableUpdater {
  #repository;
  #factory;
  #clashRules;
  #now;

  /**
   * @param {object} deps
   * @param {import('../../data/sessions/SessionsRepository.js').SessionsRepository} deps.repository
   * @param {TimetableSessionFactory} deps.factory
   * @param {import('./LessonClashRules.js').LessonClashRules} deps.clashRules
   * @param {() => Date} deps.now
   */
  constructor({ repository, factory, clashRules, now }) {
    this.#repository = repository;
    this.#factory = factory;
    this.#clashRules = clashRules;
    this.#now = now;
  }

  /** The Monday of the current week (UTC midnight, like every calendar day). */
  thisMonday() {
    const now = this.#now();
    return TimetableSessionFactory.mondayOf(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
  }

  /**
   * Saves nothing.
   * @param {import('./TimetableSessionFactory.js').SemesterData} semester
   * @param {object[]} slots slot records, as they are or as they will be
   * @param {object} [options]
   * @param {{first: Date, last: Date | null} | null} [options.weeks] only these weeks (Mondays); null = all
   * @param {boolean} [options.keepExisting] only create and delete, for when just the calendar changed
   * @returns {Promise<TimetablePlan>}
   * @throws InvalidStateError if a new or changed session clashes with another one of its day
   */
  async plan(semester, slots, { weeks = null, keepExisting = false } = {}) {
    const from = this.thisMonday();
    const now = this.#now();
    const isIn = (day) => !weeks || TimetableSessionFactory.coversWeek({ firstWeek: weeks.first, lastWeek: weeks.last }, day);
    const wanted = this.#factory.create(semester, slots.map(slotData), from).filter((s) => isIn(s.originalDate));
    const existing = (await this.#repository.findSessionsOfSlots(slots.map(({ id }) => id), from)).filter((s) => isIn(s.originalDate));

    const byWeek = new Map();
    const weekOf = (session) => {
      const key = `${session.timetableSlotId} ${TimetableSessionFactory.mondayOf(session.originalDate).getTime()}`;
      if (!byWeek.has(key)) byWeek.set(key, { want: null, rows: [] });
      return byWeek.get(key);
    };
    for (const session of wanted) weekOf(session).want = session;
    for (const row of existing) weekOf(row).rows.push(row);

    const plan = { create: [], update: [], remove: [], tooLate: [] };
    for (const { want, rows } of byWeek.values()) {
      if (rows.some(({ status }) => status !== SessionStatus.SCHEDULED)) continue;
      const open = rows.filter(({ endTime }) => endTime > now);
      if (!want) {
        plan.remove.push(...open);
        continue;
      }
      const sameDay = (row) => row.originalDate.getTime() === want.originalDate.getTime();
      const row = open.find(sameDay) ?? open[0];
      const isTaken = rows.some((other) => other !== row && sameDay(other)); // by a session that is already over
      if (want.endTime <= now) {
        if (row) plan.tooLate.push(want);
      } else if (!row) {
        if (!isTaken) plan.create.push(want);
      } else if (!keepExisting && !isTaken && differs(row, want)) {
        plan.update.push({ ...want, id: row.id });
      }
    }
    await this.#checkClashes(plan, slots);
    return plan;
  }

  /** @param {TimetablePlan} plan @returns {Promise<{created: number, changed: number, removed: number}>} */
  async apply({ create, update, remove }) {
    if (create.length + update.length + remove.length === 0) return { created: 0, changed: 0, removed: 0 };
    return this.#repository.applyTimetable({ create, update, removeIds: remove.map(({ id }) => id) });
  }

  /** Every new or changed session against the real sessions of its day. */
  async #checkClashes({ create, update, remove }, slots) {
    const planned = [...create, ...update].sort((a, b) => a.date - b.date);
    if (planned.length === 0) return;
    const replaced = new Set([...update, ...remove].map(({ id }) => id));
    const byDay = new Map();
    for (const session of await this.#repository.findActiveBetween(planned[0].date, planned.at(-1).date)) {
      if (replaced.has(session.id)) continue;
      const day = session.date.getTime();
      byDay.set(day, [...(byDay.get(day) ?? []), sessionLesson(session, { withDate: true })]);
    }
    const lessons = new Map(slots.map((slot) => [slot.id, slotLesson(slot)]));
    for (const { timetableSlotId, professorId, roomId, date, startTime, endTime } of planned) {
      const { groups } = lessons.get(timetableSlotId);
      const lesson = { professorId, roomId, groups, start: startTime.getTime(), end: endTime.getTime() };
      this.#clashRules.check(lesson, byDay.get(date.getTime()) ?? []);
    }
  }
}

/** The saved session is not (any more) what the timetable says. */
function differs(row, want) {
  const plain = ['courseId', 'professorId', 'roomId', 'lateAfterMinutes'].some((field) => row[field] !== want[field]);
  const dates = ['date', 'originalDate', 'startTime', 'endTime'].some((field) => row[field].getTime() !== want[field].getTime());
  const groupIds = row.groups.map(({ group }) => group.id);
  const groups = groupIds.length !== want.groupIds.length || want.groupIds.some((id) => !groupIds.includes(id));
  return plain || dates || groups || (row.moveId ?? null) !== want.moveId;
}
