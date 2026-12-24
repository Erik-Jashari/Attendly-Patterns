import { StaffType, StaffTypeLabels, UserRole, roleText } from '@attendly/shared';
import { useState } from 'react';
import { ROLE_LABELS } from './admin-api.js';
import { useScrollIntoView } from './useScrollIntoView.js';

const EMPTY = {
  role: UserRole.STUDENT,
  firstName: '',
  lastName: '',
  email: '',
  studentNumber: '',
  homeGroupId: '',
  paymentOverdue: false,
  staffType: StaffType.PROFESSOR,
  title: '',
  departmentId: '',
  withPassword: true,
};

/**
 * Create (no `user`) or edit a user. The role decides which fields are shown; it cannot change later.
 * `children` (the account actions of an existing user) are shown under the form, in the same card.
 */
export default function UserForm({ user, groups, departments, onSave, onCancel, children }) {
  const panelRef = useScrollIntoView();
  const [form, setForm] = useState(() => (user ? { ...EMPTY, ...nullsToEmpty(user) } : EMPTY));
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
      homeGroupId: form.homeGroupId || null,
      paymentOverdue: form.paymentOverdue,
      staffType: form.staffType,
      title: form.title || null,
      departmentId: form.departmentId || null,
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
        <h3 className="admin-wide">{user ? `${user.firstName} ${user.lastName} · ${roleText(user)}` : 'Përdorues i ri'}</h3>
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
              Grupi
              <select value={form.homeGroupId} onChange={set('homeGroupId')}>
                <option value="">Pa grup</option>
                {[...new Set(groups.map(placeOf))].map((place) => (
                  <optgroup key={place} label={place}>
                    {groups
                      .filter((g) => placeOf(g) === place)
                      .map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                          {g.direction && ` · ${g.direction.name}`}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="admin-check admin-wide">
              <input type="checkbox" checked={form.paymentOverdue} onChange={set('paymentOverdue')} />
              Vonesë në pagesë (studenti sheh një paralajmërim, por mund të skanojë)
            </label>
            {!form.homeGroupId && user?.program && (
              <p className="muted admin-wide">
                Programi i shënuar më parë: {user.program}
                {user.yearOfStudy && `, viti ${user.yearOfStudy}`}
              </p>
            )}
          </>
        )}
        {professor && (
          <>
            <label>
              Lloji
              <select value={form.staffType} onChange={set('staffType')}>
                {Object.entries(StaffTypeLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Titulli
              <input value={form.title} onChange={set('title')} placeholder="p.sh. Prof. Dr." />
            </label>
            <label>
              Departamenti
              <select value={form.departmentId} onChange={set('departmentId')}>
                <option value="">—</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            {!form.departmentId && user?.department && (
              <p className="muted admin-wide">Departamenti i shënuar më parë: {user.department}</p>
            )}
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

/** E.g. "UBT Dukagjini, viti 3 · Shkenca Kompjuterike": group names repeat between years and locations. */
function placeOf({ location, studyYear }) {
  return `${location.name}, viti ${studyYear.number} · ${studyYear.department.name}`;
}

function nullsToEmpty(object) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, value ?? '']));
}
