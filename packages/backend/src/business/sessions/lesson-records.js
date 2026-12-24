import { TimetableSessionFactory } from './TimetableSessionFactory.js';

// What the business classes need of the timetable and session records that SessionsRepository returns.

/**
 * A record as LessonClashRules needs it; a lesson for the whole course keeps all the course's groups busy.
 * @returns {import('./LessonClashRules.js').Lesson & {wholeCourse: boolean}}
 */
function lessonOf(record, start, end, label) {
  const wholeCourse = record.groups.length === 0;
  return {
    id: record.id,
    courseId: record.courseId,
    professorId: record.professorId,
    roomId: record.roomId,
    roomName: record.room.name,
    start,
    end,
    label: `${label} (${record.course.code})`,
    wholeCourse,
    groups: (wholeCourse ? record.course.groups : record.groups).map(({ group }) => group),
  };
}

/** A weekly lesson, to compare with the others of its weekday. */
export function slotLesson(slot) {
  const [start, end] = [slot.startTime, slot.endTime].map((time) => TimetableSessionFactory.minutes(time));
  return lessonOf(slot, start, end, `${slot.startTime}–${slot.endTime}`);
}

/** A session, to compare with the others of its day. `withDate` puts the day in the message as well. */
export function sessionLesson(session, { withDate = false } = {}) {
  const { startTime, endTime } = session;
  const times = [startTime, endTime].map((time) => TimetableSessionFactory.timeOf(time)).join('–');
  const day = withDate ? `më ${TimetableSessionFactory.dayKey(session.date).split('-').reverse().join('.')}, ` : '';
  return lessonOf(session, startTime.getTime(), endTime.getTime(), day + times);
}

/** A slot record as TimetableSessionFactory needs it. */
export function slotData(slot) {
  return {
    id: slot.id,
    courseId: slot.courseId,
    professorId: slot.professorId,
    roomId: slot.roomId,
    weekday: slot.weekday,
    startTime: slot.startTime,
    endTime: slot.endTime,
    lateAfterMinutes: slot.course.lateAfterMinutes,
    groupIds: slot.groups.map(({ group }) => group.id),
    moves: slot.moves ?? [],
  };
}
