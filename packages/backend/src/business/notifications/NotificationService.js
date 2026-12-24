import { AppPage, NotificationType, WEEKDAYS } from '@attendly/shared';
import { NotFoundError } from '../../common/errors/domain-errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Tells users what happened: a notification in the app (the bell), and the same text by email
 * for users who keep email notifications on. Other areas call notify(); none writes the table.
 *
 * Also implements the sessions module's SessionCancelledListener (onSessionCancelled: the session's
 * students are told not to come) and LessonMovedListener (onLessonMoved). Registered in app.js.
 */
export class NotificationService {
  static #MAX_LIST = 50;

  #repository;
  #emailSender;
  #publicUrl;
  #now;

  /**
   * @param {object} deps
   * @param {import('../../data/notifications/NotificationsRepository.js').NotificationsRepository} deps.repository
   * @param {import('../../data/notifications/EmailSender.js').EmailSender} deps.emailSender Adapter
   * @param {string} deps.publicUrl the app's address, for the link in emails
   * @param {() => Date} [deps.now]
   */
  constructor({ repository, emailSender, publicUrl, now = () => new Date() }) {
    this.#repository = repository;
    this.#emailSender = emailSender;
    this.#publicUrl = publicUrl;
    this.#now = now;
  }

  /**
   * Post: one notification per (distinct) user; an email to those who want it. A failing email is
   * logged and never undoes the notification or the action that caused it.
   * @param {string[]} userIds
   * @param {{type: string, title: string, body: string, link?: string | null}} message
   * @returns {Promise<number>} how many notifications were created
   */
  async notify(userIds, { type, title, body, link = null }) {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (ids.length === 0) return 0;
    const count = await this.#repository.createMany(ids.map((userId) => ({ userId, type, title, body, link })));
    await this.#sendEmails(ids, title, body);
    return count;
  }

  /** The newest notifications of the user, the unread count and the email preference. */
  async list(userId, limit = 30) {
    const take = Math.min(Math.max(1, limit), NotificationService.#MAX_LIST);
    const [items, unread, emailNotifications] = await Promise.all([
      this.#repository.findForUser(userId, take),
      this.#repository.countUnread(userId),
      this.#repository.getEmailPreference(userId),
    ]);
    return { unread, emailNotifications, items };
  }

  async markRead(userId, notificationId) {
    if (!(await this.#repository.markRead(notificationId, userId, this.#now()))) {
      throw new NotFoundError('Njoftimi nuk u gjet.');
    }
  }

  async markAllRead(userId) {
    await this.#repository.markAllRead(userId, this.#now());
  }

  async setEmailNotifications(userId, enabled) {
    await this.#repository.setEmailPreference(userId, Boolean(enabled));
    return { emailNotifications: Boolean(enabled) };
  }

  /** SessionCancelledListener: the students of the session's groups learn that it will not take place. */
  async onSessionCancelled(session) {
    const groupIds = session.groups.map((group) => group.id);
    const studentIds = await this.#repository.findEnrolledStudentIds(session.courseId, groupIds);
    const course = session.courseCode ?? 'Lënda';
    await this.notify(studentIds, {
      type: NotificationType.SESSION_CANCELLED,
      title: `${course}: seanca u anulua`,
      body:
        `Seanca e ${NotificationService.formatDay(session.date)} në ora ${NotificationService.formatTime(session.startTime)}` +
        `${session.room?.name ? ` (salla ${session.room.name})` : ''} nuk do të mbahet.` +
        `${session.cancelReason ? ` Arsyeja: ${session.cancelReason}` : ''}`,
      link: AppPage.MY_ATTENDANCE,
    });
  }

  /**
   * LessonMovedListener: the professor and the students of the lesson's groups get the old and the new time,
   * once for the whole move.
   * @param {import('../sessions/LessonMovedListener.js').LessonMoved} move
   */
  async onLessonMoved({ courseId, courseCode, professorId, groupIds, from, to, firstWeek, lastWeek }) {
    const { formatDay } = NotificationService;
    const time = ({ weekday, startTime, endTime, roomName }) =>
      `${WEEKDAYS.find((day) => day.value === weekday).label} ${startTime}–${endTime}, salla ${roomName}`;
    const sunday = lastWeek && new Date(lastWeek.getTime() + 6 * DAY_MS);
    const period = sunday
      ? `Vlen nga ${formatDay(firstWeek)} deri më ${formatDay(sunday)}; pastaj ora kthehet në kohën e zakonshme.`
      : `Vlen nga ${formatDay(firstWeek)} deri në fund të semestrit.`;
    const message = {
      type: NotificationType.LESSON_MOVED,
      title: `${courseCode}: ora u zhvendos`,
      body: `Koha e vjetër: ${time(from)}. Koha e re: ${time(to)}. ${period}`,
    };
    const studentIds = await this.#repository.findEnrolledStudentIds(courseId, groupIds);
    await this.notify([professorId], { ...message, link: AppPage.SESSIONS });
    await this.notify(studentIds, { ...message, link: AppPage.MY_ATTENDANCE });
  }

  /** "19.12.2026" for a @db.Date value (UTC midnight of the local day). */
  static formatDay(date) {
    const d = new Date(date);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
  }

  /** "10:00" in the server's local time (session times are local). */
  static formatTime(date) {
    const d = new Date(date);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  async #sendEmails(userIds, title, body) {
    let recipients;
    try {
      recipients = await this.#repository.findEmailRecipients(userIds);
    } catch (err) {
      console.error('Notification email lookup failed:', err);
      return;
    }
    const text =
      `${body}\n\nHapni Attendly: ${this.#publicUrl}\n\n` +
      'Këtë email e merrni sepse njoftimet me email janë të ndezura. Mund t’i fikni te zilja e njoftimeve.';
    const results = await Promise.allSettled(
      recipients.map(({ email }) => this.#emailSender.send({ to: email, subject: `Attendly: ${title}`, text })),
    );
    for (const result of results) {
      if (result.status === 'rejected') console.error('Notification email failed:', result.reason);
    }
  }
}
