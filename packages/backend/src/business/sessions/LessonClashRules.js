import { InvalidStateError } from '../../common/errors/domain-errors.js';

/**
 * @typedef {object} Lesson a weekly lesson or a one-off session, reduced to what can clash
 * @property {string} [id] empty for a new lesson
 * @property {string} courseId
 * @property {string} professorId
 * @property {string} roomId
 * @property {number} start any unit, the same for all lessons compared
 * @property {number} end
 * @property {{id: string, name: string}[]} groups the groups that are busy during the lesson
 * @property {string} [roomName]
 * @property {string} [label] for the message, e.g. "10:00–11:30 (DEV101)"
 */

/**
 * Which lessons may take place at the same time. The caller passes only lessons of the same weekday
 * or date. Knows nothing about the database, and is used for weekly lessons and one-off sessions alike.
 */
export class LessonClashRules {
  /**
   * The same course, professor, room and time is one lesson with one QR code, whatever its groups.
   * @param {Lesson} lesson
   * @param {Lesson[]} others
   * @returns {Lesson | null}
   */
  findSame(lesson, others) {
    const fields = ['courseId', 'professorId', 'roomId', 'start', 'end'];
    return others.find((other) => fields.every((field) => other[field] === lesson[field])) ?? null;
  }

  /**
   * A room, a professor and a group can each be in one lesson at a time. Back to back is fine.
   * @param {Lesson} lesson
   * @param {Lesson[]} others
   * @throws InvalidStateError
   */
  check(lesson, others) {
    const ids = new Set(lesson.groups.map((group) => group.id));
    for (const other of others) {
      if (lesson.start >= other.end || other.start >= lesson.end) continue;
      if (other.roomId === lesson.roomId) throw new InvalidStateError(`Salla ${other.roomName} është e zënë ${other.label}.`);
      if (other.professorId === lesson.professorId) throw new InvalidStateError(`Profesori ka orë tjetër ${other.label}.`);
      const busy = other.groups.find((group) => ids.has(group.id));
      if (busy) throw new InvalidStateError(`Grupi ${busy.name} ka orë tjetër ${other.label}.`);
    }
  }
}
