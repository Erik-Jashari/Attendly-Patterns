import { SessionStatus, WEEKDAYS } from '@attendly/shared';
import { useEffect, useMemo, useState } from 'react';
import { adminApi, formatDateTime, formatDay } from '../../common/admin/admin-api.js';
import '../../common/admin/admin.css';
import './AdminTimetablePage.css';
import LessonFields from './LessonFields.jsx';
import MoveLessonForm from './MoveLessonForm.jsx';
import { timetableApi } from './sessions-api.js';

const EMPTY_LESSON = { locationId: '', roomId: '', groupIds: [], courseId: '', professorId: '' };
const EMPTY_SLOT = { ...EMPTY_LESSON, weekday: 1, startTime: '08:00', endTime: '09:30' };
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

const weekdayLabel = (weekday) => WEEKDAYS.find((d) => d.value === weekday).label;

/** "04.01.2027 – 10.01.2027": from the first Monday to the Sunday of the last week. */
function movePeriod({ firstWeek, lastWeek }) {
  if (!lastWeek) return `nga ${formatDay(firstWeek)} deri në fund`;
  const sunday = new Date(lastWeek);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  return `${formatDay(firstWeek)} – ${formatDay(sunday.toISOString())}`;
}

const groupNames = ({ groups }) => groups.map((g) => g.name).join(', ') || 'Gjithë lënda';

/**
 * The admin plans the semester: a weekly timetable (one slot = "DEV101, Monday 10:00–11:30, A1")
 * whose sessions the server keeps up to date by itself, skipping holidays. A lesson can move for some weeks.
 * Below: the sessions of the next two weeks, with cancel, and one-off make-up sessions.
 */
export default function AdminTimetablePage() {
  const [semesters, setSemesters] = useState([]);
  const [semesterId, setSemesterId] = useState('');
  const [allCourses, setAllCourses] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [groups, setGroups] = useState([]);
  const [slots, setSlots] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | slot
  const [slotForm, setSlotForm] = useState(EMPTY_SLOT);
  const [moving, setMoving] = useState(null); // null | slot
  const [oneOff, setOneOff] = useState(null); // null | form
  const [message, setMessage] = useState(null);
  const [reload, setReload] = useState(0);

  // Semesters, courses, rooms and groups once.
  useEffect(() => {
    let active = true;
    Promise.all([adminApi.listSemesters(), adminApi.listCourses(), adminApi.listRooms(), adminApi.listGroups()])
      .then(([semesterList, courseList, roomList, groupList]) => {
        if (!active) return;
        setSemesters(semesterList);
        setAllCourses(courseList);
        setRooms(roomList);
        setGroups(groupList);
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
    setMoving(null);
    setSemesterId(event.target.value);
  }

  function editSlot(slot) {
    setOneOff(null);
    setMoving(null);
    setEditing(slot ?? 'new');
    setSlotForm(slot ? { ...EMPTY_SLOT, ...slot, groupIds: slot.groups.map((g) => g.id) } : EMPTY_SLOT);
  }

  async function saveSlot(event) {
    event.preventDefault();
    const { courseId, professorId, roomId, groupIds, startTime, endTime } = slotForm;
    const body = { semesterId, courseId, professorId, roomId, groupIds, weekday: Number(slotForm.weekday), startTime, endTime };
    const ok = await act(
      () => timetableApi.save(editing === 'new' ? null : editing.id, body),
      (saved) => {
        if (editing !== 'new') return 'Ora u ndryshua, bashkë me seancat e saj të ardhshme.';
        // The same lesson was already there: the server added the groups to it.
        return slots.some((s) => s.id === saved.id)
          ? `Kjo orë ekzistonte: tani është për ${groupNames(saved)}.`
          : `Ora u shtua në orar, me ${saved.sessions.created} seanca. Pushimet u anashkaluan.`;
      },
    );
    if (ok) setEditing(null);
  }

  async function deleteSlot() {
    if (!window.confirm('Të fshihet kjo orë? Seancat e saj të ardhshme (të pahapura) fshihen gjithashtu.')) return;
    const ok = await act(() => timetableApi.remove(editing.id), (r) => `Ora u fshi (${r.removedSessions} seanca të ardhshme).`);
    if (ok) setEditing(null);
  }

  function cancel(session) {
    const reason = window.prompt(`Arsyeja e anulimit të ${session.courseCode} më ${formatDateTime(session.startTime)}:`);
    if (reason !== null) act(() => timetableApi.cancel(session.id, reason), 'Seanca u anulua.');
  }

  async function createOneOff(event) {
    event.preventDefault();
    const { courseId, professorId, roomId, groupIds, date, startTime, endTime } = oneOff;
    const ok = await act(
      () => timetableApi.createSession({ courseId, professorId, roomId, groupIds, date, startTime, endTime }),
      (saved) =>
        saved.groups.length > groupIds.length ? `Kjo seancë ekzistonte: tani është për ${groupNames(saved)}.` : 'Seanca e veçantë u krijua.',
    );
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
          <button type="button" onClick={() => editSlot(null)} disabled={!semesterId}>
            Shto orë
          </button>
        </div>
      </div>

      {semester && (
        <p className="muted tt-hint">
          {formatDay(semester.startDate)} – {formatDay(semester.endDate)}, {semester.teachingWeeks} javë mësimi. Kur ruani një orë,
          seancat e saj krijohen vetë për të gjitha javët e mësimit, pa pushimet.
        </p>
      )}
      {message && <p className={`alert ${message.ok ? 'alert-ok' : 'alert-error'}`}>{message.text}</p>}

      {editing && (
        <form className="card admin-form" onSubmit={saveSlot}>
          <h3 className="admin-wide">{editing === 'new' ? 'Orë e re në orar' : `Ndrysho: ${editing.courseCode}`}</h3>
          <LessonFields
            key={editing === 'new' ? 'new' : editing.id}
            form={slotForm}
            setForm={setSlotForm}
            courses={courses}
            rooms={rooms}
            groups={groups}
          />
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
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setMoving(editing);
                    setEditing(null);
                  }}
                >
                  Zhvendos për disa javë…
                </button>
                <button type="button" className="btn-danger" onClick={deleteSlot}>
                  Fshi
                </button>
              </>
            )}
            <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>
              Mbyll
            </button>
          </div>
        </form>
      )}

      {moving && (
        <MoveLessonForm key={moving.id} slot={moving} rooms={rooms} today={localDay()} act={act} onClose={() => setMoving(null)} />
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
                    <span className="tt-slot-groups">{groupNames(slot)}</span>
                    <span>
                      Salla {slot.roomName} · {slot.locationName}
                    </span>
                    <span className="tt-slot-prof">{slot.professorName}</span>
                    {slot.moves.map((move) => (
                      <span key={move.id} className="tt-slot-move">
                        <span className="badge badge-warn">E zhvendosur</span> {weekdayLabel(move.weekday)} {move.startTime}–
                        {move.endTime}, salla {move.roomName} ({movePeriod(move)})
                      </span>
                    ))}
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
            setMoving(null);
            setOneOff({ ...EMPTY_LESSON, date: localDay(), startTime: '14:00', endTime: '15:30' });
          }}
        >
          Seancë e veçantë
        </button>
      </div>

      {oneOff && (
        <form className="card admin-form" onSubmit={createOneOff}>
          <h3 className="admin-wide">Seancë e veçantë (p.sh. orë kompensuese)</h3>
          <LessonFields form={oneOff} setForm={setOneOff} courses={allCourses} rooms={rooms} groups={groups} />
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
              <th>Grupet</th>
              <th>Salla</th>
              <th>Gjendja</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sessions.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  Nuk ka seanca. Shtoni orë në orar: seancat e tyre krijohen vetë.
                </td>
              </tr>
            )}
            {sessions.map((session) => {
              const [badgeClass, badgeText] = STATUS_BADGE[session.status];
              return (
                <tr key={session.id}>
                  <td>
                    {formatDateTime(session.startTime)} – {formatDateTime(session.endTime).slice(-5)}
                    {session.movedFrom && (
                      <div className="muted admin-sub">
                        <span className="badge badge-warn">E zhvendosur</span> Zakonisht: {weekdayLabel(session.movedFrom.weekday)}{' '}
                        {session.movedFrom.startTime}–{session.movedFrom.endTime}, salla {session.movedFrom.roomName}
                      </div>
                    )}
                  </td>
                  <td>
                    <strong>{session.courseCode}</strong> {session.courseName}
                    {!session.timetableSlotId && <span className="badge badge-warn tt-extra">e veçantë</span>}
                  </td>
                  <td>{groupNames(session)}</td>
                  <td>
                    {session.room?.name ?? '—'}
                    {session.location && <div className="muted admin-sub">{session.location.name}</div>}
                  </td>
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
