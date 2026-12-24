import { useEffect, useState } from 'react';
import { adminApi, formatDay, isoDay } from './admin-api.js';
import './admin.css';

const EMPTY = { name: '', startDate: '', endDate: '', teachingWeeks: 12, holidays: '' };

/** Semesters: their dates decide which sessions the timetable has; changing them changes the future sessions. */
export default function AdminSemestersPage() {
  const [semesters, setSemesters] = useState([]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    adminApi
      .listSemesters()
      .then((list) => active && setSemesters(list))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  function edit(semester) {
    setError(null);
    setMessage(null);
    setEditing(semester ?? 'new');
    setForm(
      semester
        ? {
            name: semester.name,
            startDate: isoDay(semester.startDate),
            endDate: isoDay(semester.endDate),
            teachingWeeks: semester.teachingWeeks,
            holidays: semester.holidays.map(isoDay).join('\n'),
          }
        : EMPTY,
    );
  }

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    try {
      const { sessions } = await adminApi.saveSemester(editing === 'new' ? null : editing.id, {
        name: form.name,
        startDate: form.startDate,
        endDate: form.endDate,
        teachingWeeks: Number(form.teachingWeeks),
        holidays: form.holidays.split(/[\s,;]+/).filter(Boolean),
      });
      const changed = sessions.created + sessions.removed > 0;
      setMessage(`Semestri u ruajt.${changed ? ` Orari u përditësua: ${sessions.created} seanca të reja, ${sessions.removed} të hequra.` : ''}`);
      setEditing(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(semester) {
    if (!window.confirm(`Të fshihet semestri ${semester.name}?`)) return;
    try {
      await adminApi.deleteSemester(semester.id);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="admin-page">
      <div className="admin-head">
        <h2>Semestrat</h2>
        <button type="button" onClick={() => edit(null)}>
          Shto semestër
        </button>
      </div>

      {editing && (
        <form className="card admin-form" onSubmit={handleSubmit}>
          <h3 className="admin-wide">{editing === 'new' ? 'Semestër i ri' : `Ndrysho: ${editing.name}`}</h3>
          <label>
            Emri
            <input required value={form.name} onChange={set('name')} placeholder="p.sh. 2026/27 Dimëror" />
          </label>
          <label>
            Fillon
            <input type="date" required value={form.startDate} onChange={set('startDate')} />
          </label>
          <label>
            Mbaron
            <input type="date" required value={form.endDate} onChange={set('endDate')} />
          </label>
          <label>
            Javë mësimi
            <input type="number" required min="1" max="53" value={form.teachingWeeks} onChange={set('teachingWeeks')} />
          </label>
          <p className="admin-wide muted">
            Seancat krijohen për kaq javë nga fillimi. Semestri mund të mbarojë më vonë, për provimet. Kur ndryshoni datat, javët ose
            pushimet, seancat e ardhshme përditësohen vetë.
          </p>
          <label className="admin-wide">
            Pushimet (VVVV-MM-DD, një për rresht)
            <textarea rows={3} value={form.holidays} onChange={set('holidays')} placeholder="2026-12-25" />
          </label>
          <div className="admin-actions admin-wide">
            <button type="submit">Ruaj</button>
            <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>
              Anulo
            </button>
          </div>
        </form>
      )}
      {error && <p className="alert alert-error">{error}</p>}
      {message && <p className="alert alert-ok">{message}</p>}

      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Semestri</th>
              <th>Periudha</th>
              <th>Lëndë</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {semesters.map((semester) => (
              <tr key={semester.id}>
                <td>
                  <strong>{semester.name}</strong>
                </td>
                <td>
                  {formatDay(semester.startDate)} – {formatDay(semester.endDate)}
                  <div className="muted admin-sub">{semester.teachingWeeks} javë mësimi</div>
                  {semester.holidays.length > 0 && (
                    <div className="muted admin-sub">Pushime: {semester.holidays.map(formatDay).join(', ')}</div>
                  )}
                </td>
                <td>{semester.courseCount}</td>
                <td>
                  <div className="admin-row-actions">
                    <button type="button" className="btn-secondary" onClick={() => edit(semester)}>
                      Ndrysho
                    </button>
                    <button type="button" className="btn-danger" onClick={() => handleDelete(semester)} disabled={semester.courseCount > 0}>
                      Fshi
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
