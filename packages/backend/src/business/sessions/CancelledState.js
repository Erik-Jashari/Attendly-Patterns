import { SessionState } from './SessionState.js';
import { SessionStatus } from './SessionStatus.js';

/** CANCELLED (final): the lesson does not take place, so nobody is marked absent. Every move is refused. */
export class CancelledState extends SessionState {
  get status() {
    return SessionStatus.CANCELLED;
  }

  get description() {
    return 'e anuluar';
  }
}
