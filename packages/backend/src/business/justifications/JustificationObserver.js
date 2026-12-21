/* eslint-disable no-unused-vars */

/**
 * «interface» Observer (design pattern): told when a justification is submitted or decided.
 * JustificationsService knows only this interface, so who reacts (notifications today, maybe
 * statistics tomorrow) is decided in app.js with addObserver().
 */
export class JustificationObserver {
  /**
   * @param {import('./Justification.js').Justification} justification the new PENDING justification
   * @returns {Promise<void> | void}
   */
  onSubmitted(justification) {
    throw new Error('Not implemented');
  }

  /**
   * @param {import('./Justification.js').Justification} justification now APPROVED or REJECTED
   * @returns {Promise<void> | void}
   */
  onDecided(justification) {
    throw new Error('Not implemented');
  }
}
