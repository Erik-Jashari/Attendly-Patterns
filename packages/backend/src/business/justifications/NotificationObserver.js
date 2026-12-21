import { AppPage, JustificationStatus, NotificationType } from '@attendly/shared';
import { NotificationService } from '../notifications/NotificationService.js';
import { JustificationObserver } from './JustificationObserver.js';

/**
 * Turns justification events into notifications: the course's professors learn about a new
 * justification, and the student learns the decision (with the professor's comment).
 */
export class NotificationObserver extends JustificationObserver {
  #notifications;
  #repository;

  /**
   * @param {NotificationService} notifications
   * @param {{findCourseProfessorIds(courseId: string): Promise<string[]>}} repository
   */
  constructor(notifications, repository) {
    super();
    this.#notifications = notifications;
    this.#repository = repository;
  }

  async onSubmitted(justification) {
    const professorIds = await this.#repository.findCourseProfessorIds(justification.courseId);
    const { student, course } = justification;
    await this.#notifications.notify(professorIds, {
      type: NotificationType.JUSTIFICATION_SUBMITTED,
      title: `${course?.code ?? 'Lënda'}: arsyetim i ri`,
      body: `${student?.firstName ?? 'Një student'} ${student?.lastName ?? ''} arsyetoi mungesën ${this.#when(justification)}.`,
      link: AppPage.JUSTIFICATIONS,
    });
  }

  async onDecided(justification) {
    const approved = justification.status === JustificationStatus.APPROVED;
    const code = justification.course?.code ?? 'Lënda';
    const comment = justification.reviewComment ? ` Komenti: ${justification.reviewComment}` : '';
    await this.#notifications.notify([justification.studentId], {
      type: approved ? NotificationType.JUSTIFICATION_APPROVED : NotificationType.JUSTIFICATION_REJECTED,
      title: approved ? `${code}: arsyetimi u pranua` : `${code}: arsyetimi u refuzua`,
      body: approved
        ? `Mungesa ${this.#when(justification)} u shënua e arsyetuar.${comment}`
        : `Arsyetimi për mungesën ${this.#when(justification)} nuk u pranua.${comment}`,
      link: AppPage.JUSTIFICATIONS,
    });
  }

  #when({ session }) {
    return session ? `e ${NotificationService.formatDay(session.date)}` : '';
  }
}
