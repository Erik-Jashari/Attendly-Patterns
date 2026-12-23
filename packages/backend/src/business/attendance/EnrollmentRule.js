import { ScanRejectReason } from '@attendly/shared';
import { RiskSignal } from './RiskSignal.js';
import { ScanRejectedError } from './ScanRejectedError.js';
import { ScanRule } from './ScanRule.js';

export class EnrollmentRule extends ScanRule {
  constructor(repository) {
    super();
    this.repository = repository;
  }

  async check({ studentId, session }) {
    if (!(await this.repository.isEnrolled(studentId, session.courseId))) {
      throw new ScanRejectedError(ScanRejectReason.NOT_ENROLLED);
    }
    return RiskSignal.NONE;
  }
}
