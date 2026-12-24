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
 *
 * @typedef {object} SemesterData
 * @property {Date} startDate first day (UTC midnight, as stored in a @db.Date column)
 * @property {Date} endDate last day
 * @property {Date[]} holidays days with no lessons
 *
 * @typedef {object} NewSessionData the fields of a ClassSession to create
 * @property {string} courseId
 * @property {string} professorId
 * @property {string} roomId
 * @property {string} timetableSlotId
 * @property {Date} date
 * @property {Date} originalDate the lesson's normal day; stays the same if the session is moved
 * @property {Date} startTime
 * @property {Date} endTime
 * @property {number} lateAfterMinutes
 * @property {string[]} groupIds
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Factory (design pattern): turns the weekly timetable into the concrete ClassSessions of a
 * semester, one per slot per matching weekday, skipping holidays and days before `from`.
 * It only computes the list; SessionsRepository.createSessions() saves it and skips sessions that
 * already exist (unique timetableSlotId + originalDate), so generating twice never creates duplicates.
 */
export class TimetableSessionFactory {
  /** "HH:MM" (00:00–23:59) */
  static TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  /**
   * @param {SemesterData} semester
   * @param {TimetableSlotData[]} slots
   * @param {Date} from first day that may get sessions (UTC midnight); usually today
   * @returns {NewSessionData[]} ordered by date, then by start time
   */
  create(semester, slots, from) {
    const holidays = new Set(semester.holidays.map((day) => TimetableSessionFactory.dayKey(day)));
    const first = Math.max(semester.startDate.getTime(), from.getTime());
    const sessions = [];

    for (let time = first; time <= semester.endDate.getTime(); time += DAY_MS) {
      const day = new Date(time);
      if (holidays.has(TimetableSessionFactory.dayKey(day))) continue;
      const weekday = day.getUTCDay() || 7; // getUTCDay: Sunday = 0 → ISO 7
      for (const slot of slots) {
        if (slot.weekday !== weekday) continue;
        sessions.push({
          courseId: slot.courseId,
          professorId: slot.professorId,
          roomId: slot.roomId,
          timetableSlotId: slot.id,
          date: day,
          originalDate: day,
          startTime: TimetableSessionFactory.at(day, slot.startTime),
          endTime: TimetableSessionFactory.at(day, slot.endTime),
          lateAfterMinutes: slot.lateAfterMinutes,
          groupIds: slot.groupIds ?? [],
        });
      }
    }
    return sessions.sort((a, b) => a.date - b.date || a.startTime - b.startTime);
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
