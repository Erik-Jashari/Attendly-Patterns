import { AttendanceStatus } from '@attendly/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const isThere = ({ status }) => status === AttendanceStatus.PRESENT || status === AttendanceStatus.LATE;
const byStart = (a, b) => a.session.startTime - b.session.startTime;

/**
 * The rule for following a lecture with another group, and the only place that knows it: a visit replaces one
 * missed session of the student's own group, of the same course, in the same week (Monday to Sunday).
 * It only decides; VisitService reads and stores.
 *
 * A record here comes with `session`: { courseId, date, startTime, status, groupIds }. `groupIds` is empty for a
 * session of the whole course, which is everybody's own, so it is never a visit and needs no replacement.
 * `homeGroupId` is the student's group when the record was made.
 */
export class SameWeekVisitPolicy {
  /** @param {Date} date a calendar day at UTC midnight @returns {{from: Date, to: Date}} its Monday and Sunday */
  weekOf(date) {
    const from = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS);
    return { from, to: new Date(from.getTime() + 6 * DAY_MS) };
  }

  /** The session is for groups, and the student's is not one of them. */
  isVisit(groupIds, homeGroupId) {
    return groupIds.length > 0 && !groupIds.includes(homeGroupId);
  }

  /**
   * Which missed sessions change. A replacement that is still valid stays; a free visit goes to the
   * earliest missed session; without a visit left the absence comes back. Excused absences stay as they are.
   * @param {object[]} records one student, one course, one week
   * @returns {{record: object, visitId: string | null}[]} null = the record is an absence again
   */
  match(records) {
    const visits = records.filter((r) => isThere(r) && this.#isVisitRecord(r)).sort(byStart);
    const missed = records
      .filter((r) => r.status === AttendanceStatus.ABSENT || r.status === AttendanceStatus.COVERED)
      .filter((r) => r.session.groupIds.includes(r.homeGroupId))
      .sort(byStart);
    const isCovered = (r) => r.status === AttendanceStatus.COVERED && visits.some(({ id }) => id === r.coveredById);

    const used = new Set(missed.filter(isCovered).map((r) => r.coveredById));
    const changes = [];
    for (const record of missed) {
      if (isCovered(record)) continue;
      const visit = visits.find(({ id }) => !used.has(id));
      if (visit) used.add(visit.id);
      else if (record.status === AttendanceStatus.ABSENT) continue;
      changes.push({ record, visitId: visit?.id ?? null });
    }
    return changes;
  }

  /**
   * The records that count for their student. Two kinds do not:
   *  - an absence in another group's session (a rejected visit): the student did not have to be there;
   *  - a visit in a week whose own session is already attended or replaced: the lecture counts once.
   * @param {object[]} records any students, courses and weeks
   */
  counted(records) {
    const weekKey = ({ studentId, session }) => `${studentId}/${session.courseId}/${this.weekOf(session.date).from.getTime()}`;
    const replacing = new Set(records.map((r) => r.coveredById).filter(Boolean));
    const attendedWeeks = new Set(
      records
        .filter((r) => r.session.status === 'CLOSED' && r.session.groupIds.includes(r.homeGroupId))
        .filter((r) => isThere(r) || r.status === AttendanceStatus.COVERED)
        .map(weekKey),
    );
    return records.filter((r) => {
      if (!this.#isVisitRecord(r)) return true;
      if (!isThere(r)) return false;
      return replacing.has(r.id) || !attendedWeeks.has(weekKey(r));
    });
  }

  #isVisitRecord({ session, homeGroupId }) {
    return this.isVisit(session.groupIds, homeGroupId);
  }
}
