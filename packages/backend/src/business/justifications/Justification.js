import { JustificationStatus } from '@attendly/shared';
import { ApprovedState } from './ApprovedState.js';
import { PendingState } from './PendingState.js';
import { RejectedState } from './RejectedState.js';

/** One shared, stateless instance per status (State pattern). */
const STATES = Object.freeze({
  [JustificationStatus.PENDING]: new PendingState(),
  [JustificationStatus.APPROVED]: new ApprovedState(),
  [JustificationStatus.REJECTED]: new RejectedState(),
});

/**
 * Domain class for the concept Justification: a student's excuse for one absence, with an
 * optional document, decided once by a professor of the course. The document bytes are never
 * part of this object (only hasDocument); they are read separately, after an access check.
 */
export class Justification {
  /**
   * @param {object} data
   * @param {string} data.id
   * @param {string} data.recordId
   * @param {string} data.studentId
   * @param {string} data.courseId
   * @param {string} data.sessionId
   * @param {string} data.reason
   * @param {import('@attendly/shared').JustificationStatusValue} data.status
   * @param {Date} data.submittedAt
   * @param {Date | null} [data.reviewedAt]
   * @param {string | null} [data.reviewerId]
   * @param {string | null} [data.reviewComment]
   * @param {string | null} [data.documentName]
   * @param {string | null} [data.documentType]
   * @param {{firstName: string, lastName: string, studentNumber: string | null} | null} [data.student]
   * @param {{code: string, name: string} | null} [data.course]
   * @param {{firstName: string, lastName: string} | null} [data.reviewer]
   * @param {{date: Date, startTime: Date} | null} [data.session] when the absence was
   */
  constructor({
    id,
    recordId,
    studentId,
    courseId,
    sessionId,
    reason,
    status,
    submittedAt,
    reviewedAt = null,
    reviewerId = null,
    reviewComment = null,
    documentName = null,
    documentType = null,
    student = null,
    course = null,
    reviewer = null,
    session = null,
  }) {
    if (!STATES[status]) throw new RangeError(`Unknown justification status: ${status}`);
    Object.assign(this, {
      id,
      recordId,
      studentId,
      courseId,
      sessionId,
      reason,
      status,
      submittedAt,
      reviewedAt,
      reviewerId,
      reviewComment,
      documentName,
      documentType,
      hasDocument: Boolean(documentName),
      student,
      course,
      reviewer,
      session,
    });
    Object.freeze(this);
  }

  /** From a database row (the data layer may not import business classes). Unknown fields are ignored. */
  static fromRecord(row) {
    return new Justification(row);
  }

  /** The State object for the current status (a getter: not serialized to JSON). */
  get state() {
    return STATES[this.status];
  }

  /** A copy with some fields changed (the object itself is frozen). */
  with(changes) {
    return new Justification({ ...this, ...changes });
  }

  /**
   * The last moment to justify an absence: the end of the day `days` days after the session.
   * @param {Date} sessionDate a @db.Date value (UTC midnight of the local day)
   * @param {number} days Course.justificationDeadlineDays
   * @returns {Date} local midnight that starts the day after the deadline day
   */
  static deadline(sessionDate, days) {
    const d = new Date(sessionDate);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days + 1);
  }
}
