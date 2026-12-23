import { RiskReason, ScanRejectReason } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRule } from './ScanRule.js';

/**
 * Looks at the student's earlier flagged attempts in the same session, so that a scan that works
 * after a refused trick still leaves a warning. Never refuses; the most serious attempt counts.
 */
export class EarlierAttemptsRule extends ScanRule {
  #repository;

  /** @param {{findFlaggedReasons(sessionId: string, studentId: string): Promise<string[]>}} repository */
  constructor(repository) {
    super();
    this.#repository = repository;
  }

  async check({ session, studentId }) {
    const reasons = await this.#repository.findFlaggedReasons(session.id, studentId);
    if (reasons.includes(ScanRejectReason.DEVICE_MISMATCH) || reasons.includes(ScanRejectReason.DEVICE_SHARED)) {
      return RiskSignal.of(RiskReason.EARLIER_DEVICE_CONFLICT);
    }
    if (reasons.includes(ScanRejectReason.OUT_OF_RANGE)) return RiskSignal.of(RiskReason.EARLIER_OUT_OF_RANGE);
    return RiskSignal.NONE;
  }
}
