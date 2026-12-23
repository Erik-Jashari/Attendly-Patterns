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
    [RiskReason.LATE_DEVICE]: 40,
    [RiskReason.EARLIER_OUT_OF_RANGE]: 20,
    [RiskReason.EARLIER_DEVICE_CONFLICT]: 40,
    [RiskReason.LOCATION_UNCERTAIN]: 40,
    [RiskReason.BLUETOOTH_OTHER_ROOM]: 40,
  });

  /**
   * Use RiskSignal.NONE, clean or of.
   * @param {{distanceMeters?: number}} [details] what the rule measured, for the scan log
   */
  constructor(points, reason, details = {}) {
    this.points = points;
    this.reason = reason;
    this.details = details;
    Object.freeze(this);
  }

  /** A clean pass of a rule that measured something. */
  static clean(details) {
    return new RiskSignal(0, null, details);
  }

  /** @param {keyof typeof RiskReason} reason */
  static of(reason, details) {
    return new RiskSignal(RiskSignal.#POINTS[reason], reason, details);
  }
}
