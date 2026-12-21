import { UserRole } from '@attendly/shared';
import { useState } from 'react';
import { ROLE_LABELS } from './admin-api.js';
import { useScrollIntoView } from './useScrollIntoView.js';

const EMPTY = {
  role: UserRole.STUDENT,
  firstName: '',
  lastName: '',
  email: '',
  studentNumber: '',
  program: '',
  yearOfStudy: '',
  title: '',
  department: '',
  withPassword: true,
};

/**
 * Create (no `user`) or edit a user. The role decides which fields are shown; it cannot change later.
 * `children` (the account actions of an existing user) are shown under the form, in the same card.
 */
export default function UserForm({ user, onSave, onCancel, children }) {
  const panelRef = useScrollIntoView();
  const [form, setForm] = useState(() =>
    user ? { ...EMPTY, ...nullsToEmpty(user), yearOfStudy: user.yearOfStudy ?? '' } : EMPTY,
  );
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (field) => (event) =>
    setForm((f) => ({ ...f, [field]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const body = {
      firstName: form.firstName,
      lastName: form.lastName,
      email: form.email,
      studentNumber: form.studentNumber || null,
      program: form.program || null,
      yearOfStudy: form.yearOfStudy ? Number(form.yearOfStudy) : null,
      title: form.title || null,
      department: form.department || null,
    };
    try {
      await onSave(user ? body : { ...body, role: form.role, withPassword: form.withPassword });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const student = form.role === UserRole.STUDENT;
  const professor = form.role === UserRole.PROFESSOR;

  return (
    <section className="card" ref={panelRef}>
      <form className="admin-form" onSubmit={handleSubmit}>
        <h3 className="admin-wide">{user ? `${user.firstName} ${user.lastName} · ${ROLE_LABELS[user.role] ?? user.role}` : 'Përdorues i ri'}</h3>
        {!user && (
          <label>
            Roli
            <select value={form.role} onChange={set('role')}>
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Emri
          <input required value={form.firstName} onChange={set('firstName')} />
        </label>
        <label>
          Mbiemri
          <input required value={form.lastName} onChange={set('lastName')} />
        </label>
        <label>
          Email
          <input type="email" required value={form.email} onChange={set('email')} />
        </label>
        {student && (
          <>
            <label>
              Numri i studentit
              <input required value={form.studentNumber} onChange={set('studentNumber')} />
            </label>
            <label>
              Programi
              <input value={form.program} onChange={set('program')} />
            </label>
            <label>
              Viti
              <input type="number" min="1" max="6" value={form.yearOfStudy} onChange={set('yearOfStudy')} />
            </label>
          </>
        )}
        {professor && (
          <>
            <label>
              Titulli
              <input value={form.title} onChange={set('title')} placeholder="p.sh. Prof. Dr." />
            </label>
            <label>
              Departamenti
              <input value={form.department} onChange={set('department')} />
            </label>
          </>
        )}
        {!user && (
          <label className="admin-check admin-wide">
            <input type="checkbox" checked={form.withPassword} onChange={set('withPassword')} />
            Krijo fjalëkalim të përkohshëm (pa të, përdoruesi kyçet vetëm me Microsoft/Google)
          </label>
        )}
        {error && <p className="alert alert-error admin-wide">{error}</p>}
        <div className="admin-actions admin-wide">
          <button type="submit" disabled={busy}>
            Ruaj
          </button>
          <button type="button" className="btn-secondary" onClick={onCancel}>
            {user ? 'Mbyll' : 'Anulo'}
          </button>
        </div>
      </form>
      {children}
    </section>
  );
}

function nullsToEmpty(object) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, value ?? '']));
}
