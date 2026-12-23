import { RiskReason } from '@attendly/shared';

/** What one passed check has to say about a scan: points (0 = nothing unusual) and why. */
export class RiskSignal {
  /** A clean pass. */
  static NONE = new RiskSignal(0, null);

  /**
   * How much each reason weighs, all in one place (RiskScore.REVIEW_THRESHOLD = 40 sends to review).
   * Starting values: tune them after trying real attacks and real classes.
   */
  static #POINTS = Object.freeze({
    [RiskReason.NEW_DEVICE]: 10,
    [RiskReason.EARLIER_OUT_OF_RANGE]: 20,
    [RiskReason.EARLIER_DEVICE_CONFLICT]: 40,
  });

  /** Use RiskSignal.of. */
  constructor(points, reason) {
    this.points = points;
    this.reason = reason;
    Object.freeze(this);
  }

  /** @param {keyof typeof RiskReason} reason */
  static of(reason) {
    return new RiskSignal(RiskSignal.#POINTS[reason], reason);
  }
}
