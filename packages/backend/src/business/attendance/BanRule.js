import { ScanRejectReason, banMessage, professorName } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

/**
 * Refuses a student whom the session's professor banned from their sessions of this course, and tells them who
 * and why. It runs for every scan, so also an exit scan or the second check of a student who is already marked.
 */
export class BanRule extends ScanRule {
  #bans;

  /** @param {Pick<import('../../data/attendance/BanRepository.js').BanRepository, 'find'>} bans */
  constructor(bans) {
    super();
    this.#bans = bans;
  }

  async check({ studentId, session }) {
    const ban = await this.#bans.find({ courseId: session.courseId, professorId: session.professorId, studentId });
    if (!ban) return RiskSignal.NONE;
    const message = banMessage({ professor: professorName(ban.professor), reason: ban.reason });
    throw new ScanRejectedError(ScanRejectReason.BANNED, { flagged: true, message });
  }
}
