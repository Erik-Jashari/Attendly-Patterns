import { SessionStatus, WEEKDAYS } from '@attendly/shared';
import { useEffect, useMemo, useState } from 'react';
import { adminApi, formatDateTime, formatDay } from '../../common/admin/admin-api.js';
import '../../common/admin/admin.css';
import './AdminTimetablePage.css';
import { timetableApi } from './sessions-api.js';

const EMPTY_SLOT = { courseId: '', professorId: '', roomId: '', weekday: 1, startTime: '08:00', endTime: '09:30' };
const UPCOMING_DAYS = 14;

const STATUS_BADGE = {
  [SessionStatus.SCHEDULED]: ['badge badge-info', 'E planifikuar'],
  [SessionStatus.OPEN]: ['badge badge-ok', 'E hapur'],
  [SessionStatus.CLOSED]: ['badge', 'E mbyllur'],
  [SessionStatus.CANCELLED]: ['badge badge-danger', 'E anuluar'],
};

/** "YYYY-MM-DD" of a local date, `plusDays` days from today. */
function localDay(plusDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + plusDays);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const professorName = (p) => [p.title, p.firstName, p.lastName].filter(Boolean).join(' ');

/** Course, professor and room pickers shared by the slot form and the one-off session form. */
function CourseFields({ form, setForm, courses, rooms }) {
  const course = courses.find((c) => c.id === form.courseId);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  function pickCourse(e) {
    const picked = courses.find((c) => c.id === e.target.value);
    // The professor must teach the course: preselect its first professor.
    setForm((f) => ({ ...f, courseId: e.target.value, professorId: picked?.professors[0]?.id ?? '' }));
  }
  return (
    <>
      <label>
        Lënda
        <select required value={form.courseId} onChange={pickCourse}>
          <option value="">Zgjidhni…</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Profesori
        <select required value={form.professorId} onChange={set('professorId')} disabled={!course}>
          <option value="">Zgjidhni…</option>
          {course?.professors.map((p) => (
            <option key={p.id} value={p.id}>
              {professorName(p)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Salla
        <select required value={form.roomId} onChange={set('roomId')}>
          <option value="">Zgjidhni…</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.location.name} · {r.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

/**
 * The admin plans the semester: a weekly timetable (one slot = "DEV101, Monday 10:00–11:30, A1")
 * from which the server generates every session of the semester, skipping holidays.
 * Below: the sessions of the next two weeks, with cancel, and one-off make-up sessions.
 */
export default function AdminTimetablePage() {
  const [semesters, setSemesters] = useState([]);
  const [semesterId, setSemesterId] = useState('');
  const [allCourses, setAllCourses] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [slots, setSlots] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | slot
  const [slotForm, setSlotForm] = useState(EMPTY_SLOT);
  const [oneOff, setOneOff] = useState(null); // null | form
  const [message, setMessage] = useState(null);
  const [reload, setReload] = useState(0);

  // Semesters, courses and rooms once.
  useEffect(() => {
    let active = true;
    Promise.all([adminApi.listSemesters(), adminApi.listCourses(), adminApi.listRooms()])
      .then(([semesterList, courseList, roomList]) => {
        if (!active) return;
        setSemesters(semesterList);
        setAllCourses(courseList);
        setRooms(roomList);
        // Start with the semester that contains today (one with courses first), else the newest.
        const today = localDay();
        const current = semesterList.filter((s) => s.startDate.slice(0, 10) <= today && today <= s.endDate.slice(0, 10));
        setSemesterId((current.find((s) => s.courseCount > 0) ?? current[0] ?? semesterList[0])?.id ?? '');
      })
      .catch((err) => active && setMessage({ ok: false, text: err.message }));
    return () => {
      active = false;
    };
  }, []);

  // The timetable of the chosen semester and the sessions of the next two weeks.
  useEffect(() => {
    if (!semesterId) return undefined;
    let active = true;
    Promise.all([
      timetableApi.list(semesterId),
      timetableApi.sessions({ from: localDay(), to: localDay(UPCOMING_DAYS) }),
    ])
      .then(([slotList, sessionList]) => {
        if (!active) return;
        setSlots(slotList);
        setSessions(sessionList);
      })
      .catch((err) => active && setMessage({ ok: false, text: err.message }));
    return () => {
      active = false;
    };
  }, [semesterId, reload]);

  const courses = useMemo(
    () => allCourses.filter((c) => (c.semester?.id ?? c.semesterId) === semesterId),
    [allCourses, semesterId],
  );
  const semester = semesters.find((s) => s.id === semesterId);
  // Monday–Friday always; Saturday and Sunday only when they have lessons.
  const days = WEEKDAYS.filter((d) => d.value <= 5 || slots.some((s) => s.weekday === d.value));

  async function act(action, successText) {
    setMessage(null);
    try {
      const result = await action();
      setMessage({ ok: true, text: typeof successText === 'function' ? successText(result) : successText });
      setReload((n) => n + 1);
      return true;
    } catch (err) {
      setMessage({ ok: false, text: err.message });
      return false;
    }
  }

  /** Closes the slot form too: its slot belongs to the previous semester. */
  function pickSemester(event) {
    setEditing(null);
    setSemesterId(event.target.value);
  }

  function editSlot(slot) {
    setOneOff(null);
    setEditing(slot ?? 'new');
    setSlotForm(slot ? { ...EMPTY_SLOT, ...slot } : EMPTY_SLOT);
  }

  async function saveSlot(event) {
    event.preventDefault();
    const body = { ...slotForm, weekday: Number(slotForm.weekday), semesterId };
    const { courseId, professorId, roomId, weekday, startTime, endTime } = body;
    const ok = await act(
      () => timetableApi.save(editing === 'new' ? null : editing.id, { semesterId, courseId, professorId, roomId, weekday, startTime, endTime }),
      editing === 'new' ? 'Ora u shtua në orar.' : 'Ora u ndryshua. Seancat e ardhshme u zhvendosën.',
    );
    if (ok) setEditing(null);
  }

  async function deleteSlot() {
    if (!window.confirm('Të fshihet kjo orë? Seancat e saj të ardhshme (të pahapura) fshihen gjithashtu.')) return;
    const ok = await act(() => timetableApi.remove(editing.id), (r) => `Ora u fshi (${r.removedSessions} seanca të ardhshme).`);
    if (ok) setEditing(null);
  }

  function generate() {
    act(
      () => timetableApi.generate(semesterId),
      (r) => `U krijuan ${r.created} seanca${r.skipped ? ` (${r.skipped} ekzistonin tashmë)` : ''}. Pushimet u anashkaluan.`,
    );
  }

  function cancel(session) {
    const reason = window.prompt(`Arsyeja e anulimit të ${session.courseCode} më ${formatDateTime(session.startTime)}:`);
    if (reason !== null) act(() => timetableApi.cancel(session.id, reason), 'Seanca u anulua.');
  }

  async function createOneOff(event) {
    event.preventDefault();
    const ok = await act(() => timetableApi.createSession(oneOff), 'Seanca e veçantë u krijua.');
    if (ok) setOneOff(null);
  }

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Orari</h2>
        <div className="admin-actions">
          <label className="tt-semester">
            Semestri
            <select value={semesterId} onChange={pickSemester}>
              {semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn-secondary" onClick={() => editSlot(null)} disabled={!semesterId}>
            Shto orë
          </button>
          <button type="button" onClick={generate} disabled={!semesterId || slots.length === 0}>
            Gjenero seancat
          </button>
        </div>
      </div>

      {semester && (
        <p className="muted tt-hint">
          {formatDay(semester.startDate)} – {formatDay(semester.endDate)}. Shtoni orët e javës, pastaj &quot;Gjenero seancat&quot; i
          krijon seancat deri në fund të semestrit.
        </p>
      )}
      {message && <p className={`alert ${message.ok ? 'alert-ok' : 'alert-error'}`}>{message.text}</p>}

      {editing && (
        <form className="card admin-form" onSubmit={saveSlot}>
          <h3 className="admin-wide">{editing === 'new' ? 'Orë e re në orar' : `Ndrysho: ${editing.courseCode}`}</h3>
          <CourseFields form={slotForm} setForm={setSlotForm} courses={courses} rooms={rooms} />
          <label>
            Dita
            <select value={slotForm.weekday} onChange={(e) => setSlotForm((f) => ({ ...f, weekday: e.target.value }))}>
              {WEEKDAYS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Fillon
            <input type="time" required value={slotForm.startTime} onChange={(e) => setSlotForm((f) => ({ ...f, startTime: e.target.value }))} />
          </label>
          <label>
            Mbaron
            <input type="time" required value={slotForm.endTime} onChange={(e) => setSlotForm((f) => ({ ...f, endTime: e.target.value }))} />
          </label>
          {courses.length === 0 && <p className="admin-wide muted">Ky semestër nuk ka lëndë. Caktojini semestrin te faqja Lëndët.</p>}
          <div className="admin-actions admin-wide">
            <button type="submit">Ruaj</button>
            {editing !== 'new' && (
              <button type="button" className="btn-danger" onClick={deleteSlot}>
                Fshi
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>
              Mbyll
            </button>
          </div>
        </form>
      )}

      {slots.length === 0 ? (
        <p className="card muted tt-empty">Ky semestër nuk ka ende orë në orar.</p>
      ) : (
        <div className="tt-week" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(140px, 1fr))` }}>
          {days.map((day) => (
            <div key={day.value} className="tt-day">
              <h3>{day.label}</h3>
              {slots
                .filter((s) => s.weekday === day.value)
                .map((slot) => (
                  <button
                    key={slot.id}
                    type="button"
                    className={`tt-slot${editing?.id === slot.id ? ' tt-slot-active' : ''}`}
                    onClick={() => editSlot(slot)}
                    title="Kliko për ta ndryshuar"
                  >
                    <span className="tt-slot-time">
                      {slot.startTime}–{slot.endTime}
                    </span>
                    <strong>{slot.courseCode}</strong>
                    <span>
                      Salla {slot.roomName} · {slot.locationName}
                    </span>
                    <span className="tt-slot-prof">{slot.professorName}</span>
                  </button>
                ))}
            </div>
          ))}
        </div>
      )}

      <div className="admin-head tt-upcoming-head">
        <h3>Seancat e {UPCOMING_DAYS} ditëve të ardhshme</h3>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            setEditing(null);
            setOneOff({ courseId: '', professorId: '', roomId: '', date: localDay(), startTime: '14:00', endTime: '15:30' });
          }}
        >
          Seancë e veçantë
        </button>
      </div>

      {oneOff && (
        <form className="card admin-form" onSubmit={createOneOff}>
          <h3 className="admin-wide">Seancë e veçantë (p.sh. orë kompensuese)</h3>
          <CourseFields form={oneOff} setForm={setOneOff} courses={allCourses} rooms={rooms} />
          <label>
            Data
            <input type="date" required min={localDay()} value={oneOff.date} onChange={(e) => setOneOff((f) => ({ ...f, date: e.target.value }))} />
          </label>
          <label>
            Fillon
            <input type="time" required value={oneOff.startTime} onChange={(e) => setOneOff((f) => ({ ...f, startTime: e.target.value }))} />
          </label>
          <label>
            Mbaron
            <input type="time" required value={oneOff.endTime} onChange={(e) => setOneOff((f) => ({ ...f, endTime: e.target.value }))} />
          </label>
          <div className="admin-actions admin-wide">
            <button type="submit">Krijo</button>
            <button type="button" className="btn-secondary" onClick={() => setOneOff(null)}>
              Mbyll
            </button>
          </div>
        </form>
      )}

      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Koha</th>
              <th>Lënda</th>
              <th>Salla</th>
              <th>Gjendja</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sessions.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  Nuk ka seanca. Shtoni orë në orar dhe klikoni &quot;Gjenero seancat&quot;.
                </td>
              </tr>
            )}
            {sessions.map((session) => {
              const [badgeClass, badgeText] = STATUS_BADGE[session.status];
              return (
                <tr key={session.id}>
                  <td>
                    {formatDateTime(session.startTime)} – {formatDateTime(session.endTime).slice(-5)}
                  </td>
                  <td>
                    <strong>{session.courseCode}</strong> {session.courseName}
                    {!session.timetableSlotId && <span className="badge badge-warn tt-extra">e veçantë</span>}
                  </td>
                  <td>{session.room?.name ?? '—'}</td>
                  <td>
                    <span className={badgeClass}>{badgeText}</span>
                    {session.cancelReason && <div className="muted tt-reason">{session.cancelReason}</div>}
                  </td>
                  <td className="admin-end">
                    {session.status === SessionStatus.SCHEDULED && (
                      <button type="button" className="btn-danger" onClick={() => cancel(session)}>
                        Anulo
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
