/**
 * The signals of all rules together. A scan that reaches this point broke no rule, so points never
 * refuse it: from the threshold on, the professor decides.
 */
export class RiskScore {
  static REVIEW_THRESHOLD = 40;

  /** @param {import('./RiskSignal.js').RiskSignal[]} signals */
  constructor(signals) {
    const raised = signals.filter((signal) => signal.points > 0);
    this.points = raised.reduce((sum, signal) => sum + signal.points, 0);
    this.reasons = Object.freeze(raised.map((signal) => signal.reason));
    /** What the rules measured, for the scan log. @type {{distanceMeters?: number}} */
    this.details = Object.assign({}, ...signals.map((signal) => signal.details));
    Object.freeze(this);
  }

  get needsReview() {
    return this.points >= RiskScore.REVIEW_THRESHOLD;
  }
}
