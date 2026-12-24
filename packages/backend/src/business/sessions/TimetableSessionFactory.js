/**
 * @typedef {object} TimetableSlotData a weekly lesson of the timetable
 * @property {string} id
 * @property {string} courseId
 * @property {string} professorId
 * @property {string} roomId
 * @property {number} weekday ISO: 1 = Monday … 7 = Sunday
 * @property {string} startTime "HH:MM", local time
 * @property {string} endTime "HH:MM", local time
 * @property {number} lateAfterMinutes the course's late tolerance, copied into each session
 * @property {string[]} [groupIds] the groups of the lesson, copied into each session; none = the whole course
 * @property {TimetableMoveData[]} [moves] oldest first; in a week with several, the newest counts
 *
 * @typedef {object} TimetableMoveData another day, time and room for some weeks
 * @property {string} id
 * @property {Date} firstWeek Monday of the first moved week
 * @property {Date | null} lastWeek Monday of the last moved week; null = the rest of the semester
 * @property {number} weekday
 * @property {string} startTime
 * @property {string} endTime
 * @property {string} roomId
 *
 * @typedef {object} SemesterData
 * @property {Date} startDate first day (UTC midnight, as stored in a @db.Date column)
 * @property {Date} endDate last day; can be weeks after the last lesson, for the exams
 * @property {number} teachingWeeks how many weeks have lessons, counted from startDate
 * @property {Date[]} holidays days with no lessons
 *
 * @typedef {object} NewSessionData the fields of a ClassSession to create
 * @property {string} courseId
 * @property {string} professorId
 * @property {string} roomId
 * @property {string} timetableSlotId
 * @property {Date} date
 * @property {Date} originalDate the lesson's normal day; stays the same if the session is moved
 * @property {string | null} moveId the move that gives the session its time; null = the normal time
 * @property {Date} startTime
 * @property {Date} endTime
 * @property {number} lateAfterMinutes
 * @property {string[]} groupIds
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Factory (design pattern): turns the weekly timetable into the concrete ClassSessions of a
 * semester: one per slot in each teaching week, at the slot's normal time or where a move puts it.
 * There is no session on a holiday, and it is not made up for at the end; the day that counts is the
 * one on which the session would really take place. It only computes the list; TimetableUpdater
 * compares it with the sessions that exist.
 */
export class TimetableSessionFactory {
  /** "HH:MM" (00:00–23:59) */
  static TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  /**
   * @param {SemesterData} semester
   * @param {TimetableSlotData[]} slots
   * @param {Date} from first day that may get sessions (UTC midnight)
   * @returns {NewSessionData[]} ordered by date, then by start time
   */
  create(semester, slots, from) {
    const holidays = new Set(semester.holidays.map((day) => TimetableSessionFactory.dayKey(day)));
    // 12 weeks are 84 days, so every weekday comes exactly 12 times, whatever day the semester starts on.
    const afterLessons = semester.startDate.getTime() + semester.teachingWeeks * 7 * DAY_MS;
    const sessions = [];

    for (let time = semester.startDate.getTime(); time < afterLessons && time <= semester.endDate.getTime(); time += DAY_MS) {
      const day = new Date(time);
      const weekday = day.getUTCDay() || 7; // getUTCDay: Sunday = 0 → ISO 7
      for (const slot of slots) {
        if (slot.weekday !== weekday) continue;
        const monday = TimetableSessionFactory.mondayOf(day);
        const { moveId, roomId, startTime, endTime, weekday: newWeekday } = TimetableSessionFactory.timeInWeek(slot, monday);
        const date = new Date(monday.getTime() + (newWeekday - 1) * DAY_MS);
        if (date < from || holidays.has(TimetableSessionFactory.dayKey(date))) continue;
        sessions.push({
          courseId: slot.courseId,
          professorId: slot.professorId,
          roomId,
          timetableSlotId: slot.id,
          date,
          originalDate: day,
          moveId,
          startTime: TimetableSessionFactory.at(date, startTime),
          endTime: TimetableSessionFactory.at(date, endTime),
          lateAfterMinutes: slot.lateAfterMinutes,
          groupIds: slot.groupIds ?? [],
        });
      }
    }
    return sessions.sort((a, b) => a.date - b.date || a.startTime - b.startTime);
  }

  /**
   * When and where the lesson takes place in one week: the newest move of that week, or the normal time.
   * A move back to exactly the normal time counts as not moved.
   * @template {TimetableSlotData} Slot
   * @param {Slot} slot
   * @param {Date} monday
   * @returns {{moveId: string | null, weekday: number, startTime: string, endTime: string, roomId: string}} the
   *   move or the slot, with `moveId`
   */
  static timeInWeek(slot, monday) {
    const move = (slot.moves ?? []).findLast((m) => TimetableSessionFactory.coversWeek(m, monday));
    return move && !TimetableSessionFactory.isSameTime(move, slot) ? { ...move, moveId: move.id } : { ...slot, moveId: null };
  }

  /** The lesson has left its normal time for the rest of the semester. @param {TimetableSlotData} slot */
  static isMovedForGood(slot) {
    const move = (slot.moves ?? []).findLast((m) => !m.lastWeek);
    return Boolean(move) && !TimetableSessionFactory.isSameTime(move, slot);
  }

  /** Same weekday, times and room. */
  static isSameTime(a, b) {
    return ['weekday', 'startTime', 'endTime', 'roomId'].every((field) => a[field] === b[field]);
  }

  /** @param {{firstWeek: Date, lastWeek: Date | null}} move @param {Date} day any day of the week */
  static coversWeek({ firstWeek, lastWeek }, day) {
    const monday = TimetableSessionFactory.mondayOf(day);
    return monday >= firstWeek && (!lastWeek || monday <= lastWeek);
  }

  /** @param {Date} day a calendar day at UTC midnight @returns {Date} the Monday of its week */
  static mondayOf(day) {
    return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS);
  }

  /**
   * The moment "HH:MM" on a calendar day, in the server's local time (the university's time zone).
   * @param {Date} day UTC midnight of the calendar day
   * @param {string} hhmm
   */
  static at(day, hhmm) {
    const [hours, minutes] = hhmm.split(':').map(Number);
    return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hours, minutes);
  }

  /** The local time of a moment as "HH:MM", the opposite of at(). @param {Date} date */
  static timeOf(date) {
    return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  }

  /** "HH:MM" → minutes after midnight, e.g. "10:30" → 630 */
  static minutes(hhmm) {
    const [hours, minutes] = hhmm.split(':').map(Number);
    return hours * 60 + minutes;
  }

  /** @param {Date} day @returns {string} "YYYY-MM-DD" of a UTC-midnight date */
  static dayKey(day) {
    return day.toISOString().slice(0, 10);
  }
}
