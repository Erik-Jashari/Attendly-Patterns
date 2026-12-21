import { ScanRejectMessages } from '@attendly/shared';
import { DomainError } from '../../common/errors/domain-errors.js';

/**
 * A scan was refused by a ScanRule (or the QR code was not valid). The message is the one the
 * student sees; `reason` is the machine-readable ScanRejectReason.
 * `flagged` marks attempts that look like cheating (shared device, another device, outside the
 * room): they are shown to the professor. `details` carries what the rule measured (e.g. distance).
 */
export class ScanRejectedError extends DomainError {
  static CODE = 'SCAN_REJECTED';

  /**
   * @param {keyof typeof ScanRejectMessages} reason
   * @param {{flagged?: boolean, details?: {distanceMeters?: number}}} [options]
   */
  constructor(reason, { flagged = false, details = {} } = {}) {
    super(ScanRejectMessages[reason], ScanRejectedError.CODE);
    this.reason = reason;
    this.flagged = flagged;
    this.details = details;
  }
}
