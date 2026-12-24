import { useState } from 'react';
import GroupPicker from './GroupPicker.jsx';
import { useScrollIntoView } from './useScrollIntoView.js';

const EMPTY = {
  code: '',
  name: '',
  credits: 6,
  maxAbsences: 3,
  justificationDeadlineDays: 7,
  lateAfterMinutes: 15,
  requireLocation: false,
  semesterId: '',
  professorIds: [],
  groupIds: [],
  withExercises: false,
};

/** Create (no `course`) or edit a course: settings, semester, professors and groups. */
export default function CourseForm({ course, semesters, professors, groups, onSave, onCancel }) {
  const [form, setForm] = useState(() =>
    course
      ? {
          ...EMPTY,
          ...course,
          semesterId: course.semester?.id ?? '',
          professorIds: course.professors.map((p) => p.id),
          groupIds: course.groups.map((g) => g.id),
        }
      : EMPTY,
  );
  const panelRef = useScrollIntoView();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const setText = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const setNumber = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value === '' ? '' : Number(e.target.value) }));
  const toggleProfessor = (id) =>
    setForm((f) => ({
      ...f,
      professorIds: f.professorIds.includes(id) ? f.professorIds.filter((p) => p !== id) : [...f.professorIds, id],
    }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onSave({
        code: form.code,
        name: form.name,
        credits: Number(form.credits),
        maxAbsences: Number(form.maxAbsences),
        justificationDeadlineDays: Number(form.justificationDeadlineDays),
        lateAfterMinutes: Number(form.lateAfterMinutes),
        requireLocation: form.requireLocation,
        semesterId: form.semesterId || null,
        professorIds: form.professorIds,
        groupIds: form.groupIds,
        ...(!course && { withExercises: form.withExercises }),
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form className="card admin-form" ref={panelRef} onSubmit={handleSubmit}>
      <h3 className="admin-wide">{course ? `Ndrysho: ${course.code}` : 'Lëndë e re'}</h3>
      <label>
        Kodi
        <input required value={form.code} onChange={setText('code')} placeholder="p.sh. DSS301" />
      </label>
      <label>
        Emri
        <input required value={form.name} onChange={setText('name')} />
      </label>
      <label>
        Semestri
        <select value={form.semesterId} onChange={setText('semesterId')}>
          <option value="">—</option>
          {semesters.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Kreditet (ECTS)
        <input type="number" min="0" max="60" required value={form.credits} onChange={setNumber('credits')} />
      </label>
      <h4 className="admin-wide admin-group">Rregullat e prezencës</h4>
      <label>
        Mungesa të lejuara
        <input type="number" min="0" max="100" required value={form.maxAbsences} onChange={setNumber('maxAbsences')} />
      </label>
      <label>
        Afati i arsyetimit (ditë)
        <input type="number" min="0" max="60" required value={form.justificationDeadlineDays} onChange={setNumber('justificationDeadlineDays')} />
      </label>
      <label>
        Vonesë pas (minuta)
        <input type="number" min="0" max="180" required value={form.lateAfterMinutes} onChange={setNumber('lateAfterMinutes')} />
      </label>
      <label className="admin-check">
        <input
          type="checkbox"
          checked={form.requireLocation}
          onChange={(e) => setForm((f) => ({ ...f, requireLocation: e.target.checked }))}
        />
        Skanimi vetëm nga lokacioni i sallës (GPS)
      </label>
      <div className="admin-wide">
        <h4 className="admin-group">Profesorët</h4>
        <div className="admin-checklist">
          {professors.map((p) => (
            <label key={p.id}>
              <input type="checkbox" checked={form.professorIds.includes(p.id)} onChange={() => toggleProfessor(p.id)} />
              {p.title ? `${p.title} ` : ''}
              {p.firstName} {p.lastName}
            </label>
          ))}
          {professors.length === 0 && <span className="muted">Nuk ka ende profesorë.</span>}
        </div>
      </div>
      <div className="admin-wide">
        <h4 className="admin-group">Grupet</h4>
        <p className="muted admin-sub">Studentët e grupeve të zgjedhura regjistrohen vetë në lëndë.</p>
        <div className="admin-group-picker">
          <GroupPicker groups={groups} selected={form.groupIds} onChange={(groupIds) => setForm((f) => ({ ...f, groupIds }))} />
        </div>
      </div>
      {!course && (
        <label className="admin-check admin-wide">
          <input
            type="checkbox"
            checked={form.withExercises}
            onChange={(e) => setForm((f) => ({ ...f, withExercises: e.target.checked }))}
          />
          Krijo edhe lëndën e ushtrimeve ({form.code.trim().toUpperCase() || 'KODI'}U), me të njëjtat grupe dhe 0 kredi
        </label>
      )}
      {error && <p className="alert alert-error admin-wide">{error}</p>}
      <div className="admin-actions admin-wide">
        <button type="submit" disabled={busy}>
          Ruaj
        </button>
        <button type="button" className="btn-secondary" onClick={onCancel}>
          Anulo
        </button>
      </div>
    </form>
  );
}
