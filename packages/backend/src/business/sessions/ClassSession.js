import { SECOND_CHECK_MINUTES } from '@attendly/shared';
import { CancelledState } from './CancelledState.js';
import { ClosedState } from './ClosedState.js';
import { OpenState } from './OpenState.js';
import { ScheduledState } from './ScheduledState.js';
import { SessionStatus } from './SessionStatus.js';

/** One shared, stateless instance per status (State pattern). */
const STATES = Object.freeze({
  [SessionStatus.SCHEDULED]: new ScheduledState(),
  [SessionStatus.OPEN]: new OpenState(),
  [SessionStatus.CLOSED]: new ClosedState(),
  [SessionStatus.CANCELLED]: new CancelledState(),
});

/**
 * @typedef {object} SessionRoom
 * @property {string} id
 * @property {string} name
 *
 * @typedef {object} SessionLocation the campus of the session's room; attendance uses the position
 *   and radius for the geofence check of a scan
 * @property {string} id
 * @property {string} name
 * @property {number | null} latitude
 * @property {number | null} longitude
 * @property {number} radiusMeters
 *
 * @typedef {object} SessionGroup
 * @property {string} id
 * @property {string} name
 * @property {string | null} direction the name of its direction, or null if it has none
 */

/**
 * Domain class for the concept ClassSession: one lesson of a course on a date, in a room,
 * conducted by one professor. It answers questions about itself and asks its State which
 * moves are allowed, but never changes its own status: status changes go through
 * SessionsRepository.updateStatusIf().
 */
export class ClassSession {
  /**
   * @param {object} data
   * @param {string} data.id
   * @param {string} data.courseId
   * @param {string} data.professorId
   * @param {Date} data.date
   * @param {Date} data.startTime
   * @param {Date} data.endTime
   * @param {string} data.roomId
   * @param {SessionRoom | null} [data.room]
   * @param {SessionLocation | null} [data.location]
   * @param {SessionGroup[]} [data.groups] the groups the session is for; empty = the whole course
   * @param {import('@attendly/shared').SessionStatusValue} data.status
   * @param {number} [data.lateAfterMinutes] a scan later than this after startTime is LATE
   * @param {string | null} [data.timetableSlotId] empty for a one-off session
   * @param {Date | null} [data.openedAt]
   * @param {Date | null} [data.closedAt]
   * @param {string | null} [data.cancelReason]
   * @param {string | null} [data.courseCode]
   * @param {string | null} [data.courseName]
   * @param {number | null} [data.enrolledCount] how many students the session is for: those of its
   *   groups, or of the whole course (only in the professor's list)
   * @param {import('./SecurityPolicyFactory.js').SecurityPolicy | null} [data.security] the settings the
   *   session was opened with; null before it opens
   * @param {Date | null} [data.secondCheckAt] when the surprise second check starts (or started)
   * @param {{date: Date, weekday: number, startTime: string, endTime: string, roomName: string} | null} [data.movedFrom]
   *   the lesson's normal time, only for a moved session and only in the admin's list
   */
  constructor({
    id,
    courseId,
    professorId,
    date,
    startTime,
    endTime,
    roomId,
    room = null,
    location = null,
    groups = [],
    status,
    lateAfterMinutes = 15,
    timetableSlotId = null,
    openedAt = null,
    closedAt = null,
    cancelReason = null,
    courseCode = null,
    courseName = null,
    enrolledCount = null,
    security = null,
    secondCheckAt = null,
    movedFrom = null,
  }) {
    if (!STATES[status]) throw new RangeError(`Unknown session status: ${status}`);
    this.id = id;
    this.courseId = courseId;
    this.professorId = professorId;
    this.date = date;
    this.startTime = startTime;
    this.endTime = endTime;
    this.roomId = roomId;
    this.room = room;
    this.location = location;
    this.groups = groups;
    this.status = status;
    this.lateAfterMinutes = lateAfterMinutes;
    this.timetableSlotId = timetableSlotId;
    this.openedAt = openedAt;
    this.closedAt = closedAt;
    this.cancelReason = cancelReason;
    this.courseCode = courseCode;
    this.courseName = courseName;
    this.enrolledCount = enrolledCount;
    this.security = security;
    this.secondCheckAt = secondCheckAt;
    this.movedFrom = movedFrom;
    Object.freeze(this);
  }

  /**
   * Builds a ClassSession from a plain database record (SessionRecord).
   * The data layer may not import business classes, so the conversion happens here.
   * If the record includes its course ({ code, name }), room (with its location) or groups, they are kept.
   */
  static fromRecord({ course, room, groups, timetableSlot: slot, ...row }) {
    const location = room?.location;
    return new ClassSession({
      id: row.id,
      courseId: row.courseId,
      professorId: row.professorId,
      date: row.date,
      startTime: row.startTime,
      endTime: row.endTime,
      roomId: row.roomId,
      room: room ? { id: room.id, name: room.name } : null,
      location: location
        ? {
            id: location.id,
            name: location.name,
            latitude: location.latitude ?? null,
            longitude: location.longitude ?? null,
            radiusMeters: location.radiusMeters,
          }
        : null,
      groups: (groups ?? []).map(({ group }) => ({
        id: group.id,
        name: group.name,
        direction: group.direction?.name ?? null,
      })),
      status: row.status,
      lateAfterMinutes: row.lateAfterMinutes,
      timetableSlotId: row.timetableSlotId,
      openedAt: row.openedAt,
      closedAt: row.closedAt,
      cancelReason: row.cancelReason,
      courseCode: course?.code ?? null,
      courseName: course?.name ?? null,
      security: row.security ? Object.freeze({ ...row.security }) : null,
      secondCheckAt: row.secondCheckAt ?? null,
      movedFrom:
        row.moveId && slot
          ? { date: row.originalDate, weekday: slot.weekday, startTime: slot.startTime, endTime: slot.endTime, roomName: slot.room.name }
          : null,
    });
  }

  /** The State object for the current status (not serialized to JSON: it is a getter). */
  get state() {
    return STATES[this.status];
  }

  /** @returns {boolean} true while students may scan */
  isOpen() {
    return this.state.acceptsScans();
  }

  /** @param {string} professorId */
  isConductedBy(professorId) {
    return this.professorId === professorId;
  }

  /** @returns {Date} the moment the session ends */
  endsAt() {
    return this.endTime;
  }

  /** @param {Date} now */
  hasEnded(now) {
    return now.getTime() > this.endsAt().getTime();
  }

  /** @returns {Date} after this moment a scan counts as LATE */
  lateAfter() {
    return new Date(this.startTime.getTime() + this.lateAfterMinutes * 60_000);
  }

  /** @returns {Date | null} after this only the professor can add a student; null = the whole class */
  scanClosesAt() {
    const minutes = this.security?.scanMinutes;
    if (!minutes) return null;
    // From the start of the lesson, or from when the professor opened it, whichever is later.
    const from = Math.max(this.startTime.getTime(), this.openedAt?.getTime() ?? 0);
    return new Date(from + minutes * 60_000);
  }

  /** @param {Date} now @returns {boolean} true while a student without a record may still scan */
  isScanWindowOpen(now) {
    const closesAt = this.scanClosesAt();
    return closesAt === null || now <= closesAt;
  }

  /** @param {Date} now @returns {boolean} true during the surprise second check */
  isSecondCheckRunning(now) {
    if (!this.secondCheckAt) return false;
    const start = this.secondCheckAt.getTime();
    return now.getTime() >= start && now.getTime() <= start + SECOND_CHECK_MINUTES * 60_000;
  }

  /** A copy with some fields changed (the object itself is frozen). */
  with(changes) {
    return new ClassSession({ ...this, ...changes });
  }
}
