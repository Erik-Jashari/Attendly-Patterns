import { AppPage, NotificationType } from '@attendly/shared';
import { AbsencesRecordedListener } from '../attendance/AbsencesRecordedListener.js';
import { LimitStatus } from './LimitStatus.js';

/**
 * Observer (design pattern): listens to the attendance module's "absences recorded" event and
 * warns the students who are now near or over the course's absence limit (FR-13, Phase 6).
 * Registered in app.js with attendanceService.addAbsencesRecordedListener(...).
 *
 * Rules, checked after every new ABSENT record:
 *  - WARNING:    the student is told how many absences are left before the limit.
 *  - OVER_LIMIT: the student is told they are over the limit; the moment they first cross it
 *                (m = maxAbsences + 1), the course's professors are told as well.
 *  - OK:         nothing.
 * The numbers come from IReportsService, so the warning always agrees with the reports.
 */
export class AbsenceLimitWarner extends AbsencesRecordedListener {
  #reports;
  #repository;
  #notifications;

  /**
   * @param {object} deps
   * @param {import('./IReportsService.js').IReportsService} deps.reports
   * @param {{ findCourseProfessorIds(courseId: string): Promise<string[]> }} deps.repository ReportsRepository
   * @param {{ notify(userIds: string[], message: object): Promise<number> }} deps.notifications NotificationService
   */
  constructor({ reports, repository, notifications }) {
    super();
    this.#reports = reports;
    this.#repository = repository;
    this.#notifications = notifications;
  }

  async onAbsencesRecorded({ courseId, studentIds }) {
    const { course, students } = await this.#reports.getLimitStandings(courseId, studentIds);
    const crossed = [];
    for (const student of students) {
      if (student.limitStatus === LimitStatus.OK) continue;
      await this.#notifications.notify([student.studentId], this.studentMessage(course, student));
      if (student.limitStatus === LimitStatus.OVER_LIMIT && student.unexcusedAbsences === course.maxAbsences + 1) {
        crossed.push(student);
      }
    }
    if (crossed.length === 0) return;
    const professorIds = await this.#repository.findCourseProfessorIds(courseId);
    for (const student of crossed) {
      await this.#notifications.notify(professorIds, this.professorMessage(course, student));
    }
  }

  /** The student's warning; the texts are Albanian like the rest of the interface. */
  studentMessage(course, { unexcusedAbsences: m, limitStatus }) {
    const max = course.maxAbsences;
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

  /** Told to the course's professors once, when a student first goes over the limit. */
  professorMessage(course, { fullName, studentNumber, unexcusedAbsences }) {
    const who = studentNumber ? `${fullName} (${studentNumber})` : fullName;
    return {
      type: NotificationType.ABSENCE_LIMIT,
      title: 'Student mbi limitin e mungesave',
      body: `${who} ka ${unexcusedAbsences} mungesa të paarsyetuara në ${course.code} ${course.name} (limiti ${course.maxAbsences}).`,
      link: AppPage.REPORTS,
    };
  }
}
