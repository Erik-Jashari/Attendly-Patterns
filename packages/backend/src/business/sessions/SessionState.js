import { InvalidStateError } from '../../common/errors/domain-errors.js';

/**
 * State (design pattern): the behaviour of a ClassSession that depends on its status.
 * Each status has one subclass (ScheduledState, OpenState, ClosedState, CancelledState) that
 * overrides only the moves it allows. Every other move falls through to this base class and
 * throws InvalidStateError, so the rules "what can happen to a session now" live in one place
 * instead of if/else chains spread over SessionsService.
 *
 * A move does not change anything by itself: it returns the status the session moves to.
 * SessionsService then saves it with one compare-and-set (SessionsRepository.updateStatusIf),
 * so two concurrent requests can never both make the same move.
 */
export class SessionState {
  /** @returns {import('@attendly/shared').SessionStatusValue} */
  get status() {
    throw new Error('Not implemented');
  }

  /** Albanian description used in error messages, e.g. "e mbyllur". */
  get description() {
    throw new Error('Not implemented');
  }

  /** @returns {boolean} true while students may scan and the QR code is shown */
  acceptsScans() {
    return false;
  }

  /**
   * @param {import('./ClassSession.js').ClassSession} _session
   * @param {Date} _now
   * @returns {import('@attendly/shared').SessionStatusValue} the status after opening
   */
  open(_session, _now) {
    throw this.refuse('hapet');
  }

  /** @returns {import('@attendly/shared').SessionStatusValue} the status after closing */
  close(_session) {
    throw this.refuse('mbyllet');
  }

  /** @returns {import('@attendly/shared').SessionStatusValue} the status after cancelling */
  cancel(_session) {
    throw this.refuse('anulohet');
  }

  /**
   * Moving the end time later keeps the status.
   * @returns {import('@attendly/shared').SessionStatusValue}
   */
  extend(_session) {
    throw this.refuse('zgjatet');
  }

  /** @param {string} verb e.g. "hapet" */
  refuse(verb) {
    return new InvalidStateError(`Seanca ${this.description} nuk mund të ${verb}.`);
  }
}
