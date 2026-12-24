import { AppPage, BAN_REASON_MAX, BAN_REASON_MIN, NotificationType, UserRole, professorName } from '@attendly/shared';
import { ForbiddenError, InvalidInputError, InvalidStateError, NotFoundError } from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';

/**
 * A professor bans a student from their own sessions of one course; the student may still follow the course with
 * another professor. The ban lasts until that professor or an admin lifts it. BanRule refuses the scans.
 */
export class BanService {
  #bans;
  #notifications;
  #audit;

  /**
   * @param {object} deps
   * @param {import('../../data/attendance/BanRepository.js').BanRepository} deps.bans
   * @param {{ notify(userIds: string[], message: object): Promise<number> }} deps.notifications NotificationService
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   */
  constructor({ bans, notifications, audit }) {
    this.#bans = bans;
    this.#notifications = notifications;
    this.#audit = audit;
  }

  /** The students this professor banned in the course. */
  async listOwn(courseId, professorId) {
    return (await this.#bans.findByProfessor(courseId, professorId)).map(banView);
  }

  /** Every ban of one student, for the admin. */
  async listOfStudent(studentId) {
    return (await this.#bans.findByStudent(studentId)).map(banView);
  }

  /**
   * Pre: the professor teaches the course, the student is enrolled in it and not banned yet, the reason has
   * 3–300 characters.
   * Post: the student's scans in this professor's sessions of the course are refused from now on; the student is
   * told; an audit entry. Attendance from before stays as it was.
   */
  async ban(actor, courseId, studentId, reason) {
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length < BAN_REASON_MIN || text.length > BAN_REASON_MAX) {
      throw new InvalidInputError(`Shkruani arsyen (${BAN_REASON_MIN}–${BAN_REASON_MAX} shkronja).`);
    }
    if (!(await this.#bans.teaches(actor.id, courseId))) throw new ForbiddenError('Nuk e jepni këtë lëndë.');
    if (!(await this.#bans.isEnrolled(studentId, courseId))) {
      throw new InvalidStateError('Studenti nuk është i regjistruar në këtë lëndë.');
    }
    const ban = await this.#bans.create({ courseId, professorId: actor.id, studentId, reason: text });
    if (!ban) throw new InvalidStateError('Studenti është përjashtuar tashmë.');
    await this.#record(actor, AuditAction.STUDENT_BANNED, ban);
    await this.#tell(ban, {
      type: NotificationType.BANNED,
      title: `${ban.course.code}: jeni përjashtuar nga seancat`,
      body:
        `Nuk mund të skanoni më në seancat e lëndës ${ban.course.name} me ${professorName(ban.professor)}. Lëndën mund ta ndiqni me një profesor tjetër. ` +
        `Arsyeja: ${ban.reason}`,
    });
    return banView(ban);
  }

  /** Pre: the actor made the ban or is an admin. Post: the student may scan again and is told; an audit entry. */
  async lift(actor, { courseId, professorId, studentId }) {
    if (actor.role !== UserRole.ADMIN && actor.id !== professorId) {
      throw new ForbiddenError('Përjashtimin e heq vetëm profesori që e ka vendosur ose administratori.');
    }
    const ban = await this.#bans.find({ courseId, professorId, studentId });
    if (!ban || !(await this.#bans.delete(ban))) throw new NotFoundError('Studenti nuk është i përjashtuar.');
    await this.#record(actor, AuditAction.BAN_LIFTED, ban);
    await this.#tell(ban, {
      type: NotificationType.BAN_LIFTED,
      title: `${ban.course.code}: përjashtimi u hoq`,
      body: `Mund të skanoni përsëri në seancat e lëndës ${ban.course.name} me ${professorName(ban.professor)}.`,
    });
  }

  /** A failing notification never undoes the ban. */
  async #tell({ studentId }, message) {
    try {
      await this.#notifications.notify([studentId], { ...message, link: AppPage.MY_ATTENDANCE });
    } catch (err) {
      console.error('Ban notification failed:', err);
    }
  }

  #record(actor, action, { courseId, professorId, studentId, reason, course }) {
    return this.#audit.record({
      action,
      actorId: actor.id,
      entityType: 'User',
      entityId: studentId,
      details: { courseId, course: course.code, professorId, reason },
      ip: actor.ip ?? null,
    });
  }
}

function banView({ courseId, professorId, studentId, reason, createdAt, course, professor }) {
  return { courseId, courseCode: course.code, professorId, professor: professorName(professor), studentId, reason, createdAt };
}
