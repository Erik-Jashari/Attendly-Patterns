import { InvalidStateError } from '../../common/errors/domain-errors.js';
import { SessionState } from './SessionState.js';
import { SessionStatus } from './SessionStatus.js';

/** SCHEDULED: the session is planned. It can be opened (until its end time), cancelled or extended. */
export class ScheduledState extends SessionState {
  get status() {
    return SessionStatus.SCHEDULED;
  }

  get description() {
    return 'e planifikuar';
  }

  open(session, now) {
    if (session.hasEnded(now)) throw new InvalidStateError('Seanca ka përfunduar dhe nuk mund të hapet.');
    return SessionStatus.OPEN;
  }

  cancel() {
    return SessionStatus.CANCELLED;
  }

  extend() {
    return SessionStatus.SCHEDULED;
  }
}
