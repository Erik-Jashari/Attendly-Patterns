import { AppPage, NotificationType } from '@attendly/shared';
import { AbsencesRecordedListener } from '../attendance/AbsencesRecordedListener.js';
import { LimitStatus } from './LimitStatus.js';

/**
 * Observer (design pattern): listens to the attendance module's "absences recorded" event and
 * warns the students who are now near or over the absence limit of their professor (FR-13, Phase 6).
 * Registered in app.js with attendanceService.addAbsencesRecordedListener(...).
 *
 * Rules, checked after every new ABSENT record:
 *  - WARNING:    the student is told how many absences are left before the limit.
 *  - OVER_LIMIT: the student is told they are over the limit; the first time, the professor of their
 *                home group is told as well. Not at "limit + 1": a limit lowered below the absences a
 *                student already has would skip that number.
 *  - OK:         nothing. Also when the professor set no limit.
 * The numbers come from IReportsService, so the warning always agrees with the reports.
 */
export class AbsenceLimitWarner extends AbsencesRecordedListener {
  #reports;
  #notifications;

  /**
   * @param {object} deps
   * @param {import('./IReportsService.js').IReportsService} deps.reports
   * @param {{ notify(userIds: string[], message: object): Promise<number> }} deps.notifications NotificationService
   */
  constructor({ reports, notifications }) {
    super();
    this.#reports = reports;
    this.#notifications = notifications;
  }

  async onAbsencesRecorded({ courseId, studentIds }) {
    const { course, students } = await this.#reports.getLimitStandings(courseId, studentIds);
    const idsOf = (list) => list.map((student) => student.studentId);
    const isOver = ({ limitStatus }) => limitStatus === LimitStatus.OVER_LIMIT;
    const firstTime = await this.#reports.claimOverLimitNotices(courseId, {
      over: idsOf(students.filter(isOver)),
      notOver: idsOf(students.filter((student) => !isOver(student))),
    });
    for (const student of students) {
      if (student.limitStatus === LimitStatus.OK) continue;
      await this.#notifications.notify([student.studentId], this.studentMessage(course, student));
      if (firstTime.includes(student.studentId)) {
        await this.#notifications.notify(student.professorIds, this.professorMessage(course, student));
      }
    }
  }

  /** The student's warning; the texts are Albanian like the rest of the interface. */
  studentMessage(course, { unexcusedAbsences: m, maxAbsences: max, limitStatus }) {
    const subject = `${course.code} ${course.name}`;
    if (limitStatus === LimitStatus.OVER_LIMIT) {
      return {
        type: NotificationType.ABSENCE_LIMIT,
        title: 'Keni kaluar limitin e mungesave',
        body: `${subject}: keni ${m} mungesa të paarsyetuara, limiti është ${max}. Flisni me profesorin e lëndës.`,
        link: AppPage.MY_ATTENDANCE,
      };
    }
    const left = max - m;
    return {
      type: NotificationType.ABSENCE_LIMIT,
      title: 'Jeni afër limitit të mungesave',
      body:
        left > 0
          ? `${subject}: keni ${m} mungesa të paarsyetuara nga ${max} të lejuara. Ju ${left === 1 ? 'mbetet edhe 1 mungesë' : `mbeten edhe ${left} mungesa`}.`
          : `${subject}: keni arritur limitin (${max} mungesa të paarsyetuara). Edhe një mungesë dhe e kaloni atë.`,
      link: AppPage.MY_ATTENDANCE,
    };
  }

  /** Told to the professor of the student's group once, when a student first goes over the limit. */
  professorMessage(course, { fullName, studentNumber, group, unexcusedAbsences, maxAbsences }) {
    const details = [studentNumber, group?.name].filter(Boolean).join(', ');
    const who = details ? `${fullName} (${details})` : fullName;
    return {
      type: NotificationType.ABSENCE_LIMIT,
      title: 'Student mbi limitin e mungesave',
      body: `${who} ka ${unexcusedAbsences} mungesa të paarsyetuara në ${course.code} ${course.name} (limiti ${maxAbsences}).`,
      link: AppPage.REPORTS,
    };
  }
}
