import { JustificationStatus } from '@attendly/shared';
import { JustificationState } from './JustificationState.js';

/** Submitted, waiting for the professor: the only state that can be approved or rejected. */
export class PendingState extends JustificationState {
  approve() {
    return JustificationStatus.APPROVED;
  }

  reject() {
    return JustificationStatus.REJECTED;
  }

  isFinal() {
    return false;
  }
}
