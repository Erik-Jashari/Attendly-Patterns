// justifications module: constants shared by backend and frontend.

/** @typedef {'PENDING' | 'APPROVED' | 'REJECTED'} JustificationStatusValue */

/**
 * States of a Justification: PENDING → APPROVED or PENDING → REJECTED; both decisions are final.
 * The allowed moves are defined by the State classes in backend/src/business/justifications
 * (PendingState, ApprovedState, RejectedState).
 */
export const JustificationStatus = Object.freeze({
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
});

/** Optional document of a justification: a PDF or a photo, at most 5 MB. */
export const JUSTIFICATION_DOCUMENT = Object.freeze({
  maxBytes: 5 * 1024 * 1024,
  types: Object.freeze(['application/pdf', 'image/jpeg', 'image/png']),
  accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png',
});

export const JUSTIFICATION_REASON_MIN = 10;
export const JUSTIFICATION_REASON_MAX = 1000;
