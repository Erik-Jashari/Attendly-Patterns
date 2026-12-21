import { useEffect, useState } from 'react';
import { adminApi } from './admin-api.js';
import CsvImportPanel from './CsvImportPanel.jsx';

/** The students of one course: list, enroll by email/student number or CSV, drop. */
export default function EnrollmentsPanel({ course, onChanged }) {
  const [enrollments, setEnrollments] = useState([]);
  const [identifiers, setIdentifiers] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    adminApi
      .listEnrollments(course.id)
      .then((list) => active && setEnrollments(list))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [course.id, reload]);

  function changed() {
    setReload((n) => n + 1);
    onChanged();
  }

  async function handleEnroll(event) {
    event.preventDefault();
    setError(null);
    try {
      const response = await adminApi.enroll(course.id, identifiers.split(/[\s,;]+/).filter(Boolean));
      setResult(response);
      if (response.enrolled > 0) {
        setIdentifiers('');
        changed();
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDrop(student) {
    if (!window.confirm(`Të çregjistrohet ${student.firstName} ${student.lastName} nga ${course.code}?`)) return;
    try {
      await adminApi.dropStudent(course.id, student.id);
      changed();
    } catch (err) {
      setError(err.message);
    }
  }

  const active = enrollments.filter((e) => e.status === 'ACTIVE');

  return (
    <section className="card admin-page">
      <h3>
        Studentët e {course.code} · {course.name} ({active.length})
      </h3>

      <form className="admin-form" onSubmit={handleEnroll}>
        <label className="admin-wide">
          Regjistro studentë (email ose numër studenti, një për rresht)
          <textarea rows={3} value={identifiers} onChange={(e) => setIdentifiers(e.target.value)} />
        </label>
        <div className="admin-actions admin-wide">
          <button type="submit" disabled={!identifiers.trim()}>
            Regjistro
          </button>
        </div>
      </form>
      {result?.errors.length > 0 && (
        <div className="alert alert-error">
          Askush nuk u regjistrua:
          <ul className="admin-errors">
            {result.errors.map((e, i) => (
              <li key={i}>{e.message}</li>
            ))}
          </ul>
        </div>
      )}
      {result?.enrolled > 0 && <p className="alert alert-ok">U regjistruan {result.enrolled} studentë.</p>}
      {error && <p className="alert alert-error">{error}</p>}

      <CsvImportPanel
        title="Regjistro me CSV"
        help={
          <>
            Një kolonë <code>email</code> ose <code>numri i studentit</code>. Nëse një rresht ka gabim, askush nuk regjistrohet.
          </>
        }
        onImport={async (csv) => {
          const response = await adminApi.importEnrollments(course.id, csv);
          if (response.enrolled > 0) changed();
          return response;
        }}
        renderResult={(r) => <p className="alert alert-ok">U regjistruan {r.enrolled} studentë.</p>}
      />

      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Studenti</th>
              <th>Numri</th>
              <th>Email</th>
              <th>Statusi</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {enrollments.map(({ student, status }) => (
              <tr key={student.id}>
                <td>
                  {student.firstName} {student.lastName}
                </td>
                <td>{student.studentNumber ?? '—'}</td>
                <td>{student.email}</td>
                <td>
                  <span className={`badge ${status === 'ACTIVE' ? 'badge-ok' : ''}`}>
                    {status === 'ACTIVE' ? 'I regjistruar' : 'I çregjistruar'}
                  </span>
                </td>
                <td>
                  {status === 'ACTIVE' && (
                    <button type="button" className="btn-danger" onClick={() => handleDrop(student)}>
                      Çregjistro
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {enrollments.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  Nuk ka studentë.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
