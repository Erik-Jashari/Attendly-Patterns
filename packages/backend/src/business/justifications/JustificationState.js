import { InvalidStateError } from '../../common/errors/domain-errors.js';

/**
 * State (design pattern): what a justification may do in its current status. Each status is one
 * subclass; Justification asks its state, so the rule "only a pending justification can be
 * decided" lives in one place. A state only answers; JustificationsService saves the change.
 */
export class JustificationState {
  /**
   * @param {import('./Justification.js').Justification} _justification
   * @returns {string} the status after approving
   */
  approve(_justification) {
    throw new InvalidStateError('Ky arsyetim është vendosur tashmë.');
  }

  /**
   * @param {import('./Justification.js').Justification} _justification
   * @returns {string} the status after rejecting
   */
  reject(_justification) {
    throw new InvalidStateError('Ky arsyetim është vendosur tashmë.');
  }

  /** @returns {boolean} true when no move is possible any more */
  isFinal() {
    return true;
  }
}
