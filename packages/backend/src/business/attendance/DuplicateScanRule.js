import { ScanRejectReason } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

export class DuplicateScanRule extends ScanRule {
  constructor(repository) {
    super();
    this.repository = repository;
  }

  async check({ studentId, session, secondCheck, checkOut }) {
    // During the second check, and on the way out, another scan is exactly what is asked for.
    if (secondCheck || checkOut) return RiskSignal.NONE;
    if (await this.repository.findBySessionAndStudent(session.id, studentId)) {
      throw new ScanRejectedError(ScanRejectReason.ALREADY_SCANNED);
    }
    return RiskSignal.NONE;
  }
}
