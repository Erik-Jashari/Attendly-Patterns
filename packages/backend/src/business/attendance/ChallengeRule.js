import { ScanRejectReason } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

/**
 * The scan must carry an unused challenge that the server gave this student moments ago.
 * Runs after SignatureRule, which proves that the phone signed this challenge together with the
 * scan: without that, a new challenge could be attached to an old request.
 * Not flagged: a slow connection can make an honest challenge expire.
 */
export class ChallengeRule extends ScanRule {
  #challenges;

  /** @param {import('./ScanChallengeStore.js').ScanChallengeStore} challenges the one AttendanceService issues from */
  constructor(challenges) {
    super();
    this.#challenges = challenges;
  }

  async check({ challenge, studentId }) {
    if (!this.#challenges.consume(challenge, studentId)) {
      throw new ScanRejectedError(ScanRejectReason.CHALLENGE_INVALID);
    }
    return RiskSignal.NONE;
  }
}
