import { DomainError } from '../../common/errors/domain-errors.js';

/** Too many wrong passwords: the account is locked for a while (errorHandler answers 423). */
export class AccountLockedError extends DomainError {
  /** @param {Date} until */
  constructor(until) {
    const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000));
    super(`Llogaria është bllokuar përkohësisht pas shumë tentimeve. Provoni pas ${minutes} minutash.`, 'ACCOUNT_LOCKED');
    this.until = until;
  }
}
