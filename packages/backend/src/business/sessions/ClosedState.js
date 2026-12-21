import { SessionState } from './SessionState.js';
import { SessionStatus } from './SessionStatus.js';

/** CLOSED (final): attendance is decided and the absences are recorded. Every move is refused. */
export class ClosedState extends SessionState {
  get status() {
    return SessionStatus.CLOSED;
  }

  get description() {
    return 'e mbyllur';
  }
}
