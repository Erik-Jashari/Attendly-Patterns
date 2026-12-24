import { WEEKDAYS } from '@attendly/shared';
import { useState } from 'react';
import { timetableApi } from './sessions-api.js';

const DURATION = { ONE: 'one', SEVERAL: 'several', REST: 'rest' };

/** The lesson's next normal day, so the form does not start with a week whose lesson is already over. */
function nextLesson(today, weekday) {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + ((weekday - (day.getUTCDay() || 7) + 7) % 7));
  return day.toISOString().slice(0, 10);
}

/**
 * Moves a weekly lesson for a week, some weeks or the rest of the semester. The form starts with the
 * lesson's normal time, so saving that for a period undoes an earlier move.
 * @param {{slot: object, rooms: object[], today: string, act: Function, onClose: Function}} props
 *   `act(action, successText)` runs the request, shows its result and returns whether it worked
 */
export default function MoveLessonForm({ slot, rooms, today, act, onClose }) {
  const [form, setForm] = useState({
    weekday: slot.weekday,
    startTime: slot.startTime,
    endTime: slot.endTime,
    roomId: slot.roomId,
    from: nextLesson(today, slot.weekday),
    duration: DURATION.ONE,
    weeks: 2,
  });
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    const { startTime, endTime, roomId, from, duration } = form;
    const weeks = { [DURATION.ONE]: 1, [DURATION.SEVERAL]: Number(form.weeks), [DURATION.REST]: null }[duration];
    const ok = await act(
      () => timetableApi.move(slot.id, { weekday: Number(form.weekday), startTime, endTime, roomId, from, weeks }),
      (r) =>
        `U zhvendosën ${r.movedSessions} seanca. Profesori dhe studentët u njoftuan.` +
        (r.onHolidays > 0 ? ` ${r.onHolidays} seanca bien në pushim dhe nuk mbahen.` : ''),
    );
    if (ok) onClose();
  }

  return (
    <form className="card admin-form" onSubmit={submit}>
      <h3 className="admin-wide">
        Zhvendos: {slot.courseCode}, {WEEKDAYS.find((d) => d.value === slot.weekday).label} {slot.startTime}–{slot.endTime}
      </h3>
      <label>
        Dita e re
        <select value={form.weekday} onChange={set('weekday')}>
          {WEEKDAYS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Fillon
        <input type="time" required value={form.startTime} onChange={set('startTime')} />
      </label>
      <label>
        Mbaron
        <input type="time" required value={form.endTime} onChange={set('endTime')} />
      </label>
      <label>
        Salla
        <select value={form.roomId} onChange={set('roomId')}>
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.name} · {room.location.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Nga java e datës
        <input type="date" required min={today} value={form.from} onChange={set('from')} />
      </label>
      <label>
        Sa zgjat
        <select value={form.duration} onChange={set('duration')}>
          <option value={DURATION.ONE}>1 javë</option>
          <option value={DURATION.SEVERAL}>Disa javë</option>
          <option value={DURATION.REST}>Deri në fund të semestrit</option>
        </select>
      </label>
      {form.duration === DURATION.SEVERAL && (
        <label>
          Numri i javëve
          <input type="number" required min="2" max="53" value={form.weeks} onChange={set('weeks')} />
        </label>
      )}
      <p className="admin-wide muted tt-lesson-hint">
        Çdo seancë mbetet brenda javës së vet (e hënë – e diel). Pas periudhës ora kthehet vetë në kohën e zakonshme. Për
        një javë tjetër, anuloni seancën dhe shtoni një &quot;Seancë të veçantë&quot;.
      </p>
      <div className="admin-actions admin-wide">
        <button type="submit">Zhvendos</button>
        <button type="button" className="btn-secondary" onClick={onClose}>
          Mbyll
        </button>
      </div>
    </form>
  );
}
