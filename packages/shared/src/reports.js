// reports module: constants shared by backend and frontend.

/** @typedef {'OK' | 'WARNING' | 'OVER_LIMIT'} LimitStatusValue */

/**
 * A student's standing against the absence limit of their professor (m = unexcused absences):
 *  - OK          m < maxAbsences − 1, no absences at all, or no limit
 *  - WARNING     maxAbsences − 1 ≤ m ≤ maxAbsences
 *  - OVER_LIMIT  m > maxAbsences
 */
export const LimitStatus = Object.freeze({
  OK: 'OK',
  WARNING: 'WARNING',
  OVER_LIMIT: 'OVER_LIMIT',
});

/** @typedef {'COURSE' | 'OWN' | 'NONE'} AbsenceLimitTypeValue */

/** The absence limit a professor chooses for each of their courses (the page with their scan rules). */
export const AbsenceLimitType = Object.freeze({
  COURSE: 'COURSE', // the course's number, set by the admin
  OWN: 'OWN', // the professor's own number
  NONE: 'NONE', // absences are recorded, but nobody is warned
});

/** Allowed export formats (FR-11). Each one is a ReportExporter registered in the backend's app.js. */
export const ReportFormat = Object.freeze({
  CSV: 'csv',
  PDF: 'pdf',
  XLSX: 'xlsx',
});

/** The largest number a professor can enter as a headcount. */
export const MAX_HEADCOUNT = 1000;

/** What a headcount says about the marked students. */
export const HeadcountResult = Object.freeze({
  MATCH: 'MATCH',
  TOO_MANY_MARKED: 'TOO_MANY_MARKED',
  NOT_ALL_MARKED: 'NOT_ALL_MARKED',
});

/**
 * Compares a count with the students who were marked when it was made.
 * @param {{ people: number, marked: number }} count
 * @returns {{ result: keyof typeof HeadcountResult, difference: number }} difference is never negative
 */
export function compareHeadcount({ people, marked }) {
  const difference = Math.abs(marked - people);
  if (difference === 0) return { result: HeadcountResult.MATCH, difference };
  return { result: marked > people ? HeadcountResult.TOO_MANY_MARKED : HeadcountResult.NOT_ALL_MARKED, difference };
}

/** Weekdays in the trends heatmap, Monday first (index 0 = Monday). */
export const WEEKDAY_SHORT = Object.freeze(['Hën', 'Mar', 'Mër', 'Enj', 'Pre', 'Sht', 'Die']);
