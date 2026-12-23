/* eslint-disable no-unused-vars */

/**
 * One scan check (Strategy). Implementations throw ScanRejectedError to refuse the scan (a broken
 * rule), or return a RiskSignal: RiskSignal.NONE for a clean pass, otherwise points and a reason.
 */
export class ScanRule {
  /**
   * @param {import('./ScanContext.js').ScanContext} ctx
   * @returns {Promise<import('./RiskSignal.js').RiskSignal>}
   */
  async check(ctx) {
    throw new Error('Not implemented');
  }
}
