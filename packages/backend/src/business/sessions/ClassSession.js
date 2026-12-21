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
 * @typedef {object} SessionRoom where the session takes place; attendance uses the position
 *   and radius for the geofence check of a scan
 * @property {string} id
 * @property {string} name
 * @property {string | null} building
 * @property {number | null} latitude
 * @property {number | null} longitude
 * @property {number} radiusMeters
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
   * @param {import('@attendly/shared').SessionStatusValue} data.status
   * @param {number} [data.lateAfterMinutes] a scan later than this after startTime is LATE
   * @param {string | null} [data.timetableSlotId] empty for a one-off session
   * @param {Date | null} [data.openedAt]
   * @param {Date | null} [data.closedAt]
   * @param {string | null} [data.cancelReason]
   * @param {string | null} [data.courseCode]
   * @param {string | null} [data.courseName]
   * @param {number | null} [data.enrolledCount] students enrolled in the course (only in the professor's list)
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
    status,
    lateAfterMinutes = 15,
    timetableSlotId = null,
    openedAt = null,
    closedAt = null,
    cancelReason = null,
    courseCode = null,
    courseName = null,
    enrolledCount = null,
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
    this.status = status;
    this.lateAfterMinutes = lateAfterMinutes;
    this.timetableSlotId = timetableSlotId;
    this.openedAt = openedAt;
    this.closedAt = closedAt;
    this.cancelReason = cancelReason;
    this.courseCode = courseCode;
    this.courseName = courseName;
    this.enrolledCount = enrolledCount;
    Object.freeze(this);
  }

  /**
   * Builds a ClassSession from a plain database record (SessionRecord).
   * The data layer may not import business classes, so the conversion happens here.
   * If the record includes its course ({ code, name }) or room, they are kept.
   */
  static fromRecord({ course, room, ...row }) {
    return new ClassSession({
      id: row.id,
      courseId: row.courseId,
      professorId: row.professorId,
      date: row.date,
      startTime: row.startTime,
      endTime: row.endTime,
      roomId: row.roomId,
      room: room
        ? {
            id: room.id,
            name: room.name,
            building: room.building ?? null,
            latitude: room.latitude ?? null,
            longitude: room.longitude ?? null,
            radiusMeters: room.radiusMeters,
          }
        : null,
      status: row.status,
      lateAfterMinutes: row.lateAfterMinutes,
      timetableSlotId: row.timetableSlotId,
      openedAt: row.openedAt,
      closedAt: row.closedAt,
      cancelReason: row.cancelReason,
      courseCode: course?.code ?? null,
      courseName: course?.name ?? null,
      enrolledCount: course?._count?.enrollments ?? null,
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

  /** A copy with some fields changed (the object itself is frozen). */
  with(changes) {
    return new ClassSession({ ...this, ...changes });
  }
}
