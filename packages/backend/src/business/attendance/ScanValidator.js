import { RiskScore } from './RiskScore.js';

/** Runs the scan rules in order; the first failing rule stops the scan, the others add up to its risk score. */
export class ScanValidator {
  /** @param {import('./ScanRule.js').ScanRule[]} rules */
  constructor(rules) {
    this.rules = rules;
  }

  /** @returns {Promise<RiskScore>} */
  async validate(ctx) {
    const signals = [];
    for (const rule of this.rules) {
      signals.push(await rule.check(ctx));
    }
    return new RiskScore(signals);
  }
}
