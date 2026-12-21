import { SessionState } from './SessionState.js';
import { SessionStatus } from './SessionStatus.js';

/**
 * OPEN: students scan the rotating QR code. It can be closed or extended. It cannot be
 * cancelled: some students may already be marked present, so the professor closes it instead.
 */
export class OpenState extends SessionState {
  get status() {
    return SessionStatus.OPEN;
  }

  get description() {
    return 'e hapur';
  }

  acceptsScans() {
    return true;
  }

  close() {
    return SessionStatus.CLOSED;
  }

  extend() {
    return SessionStatus.OPEN;
  }
}
