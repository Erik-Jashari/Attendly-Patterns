import { ScanRejectReason } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

/**
 * Sessions whose security settings ask for face, fingerprint or PIN: the student must have confirmed
 * with their passkey moments ago (PasskeyService), once per scan.
 * Runs late, so a scan refused for another reason (outside the room) does not use the confirmation up.
 * Not flagged: the session may have opened after the student opened the camera.
 */
export class UserVerificationRule extends ScanRule {
  #verifications;

  /** @param {import('./ScanChallengeStore.js').ScanChallengeStore} verifications the one PasskeyService issues from */
  constructor(verifications) {
    super();
    this.#verifications = verifications;
  }

  async check({ session, verification, studentId }) {
    if (session.security?.userVerification && !this.#verifications.consume(verification, studentId)) {
      throw new ScanRejectedError(ScanRejectReason.VERIFICATION_REQUIRED);
    }
    return RiskSignal.NONE;
  }
}
