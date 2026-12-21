import { useEffect, useState } from 'react';
import CourseRateBar from './CourseRateBar.jsx';
import { formatRate } from './labels.js';
import { getUniversityOverview } from './reports-api.js';
import './reports.css';

/**
 * The admin's university overview (Phase 6): headline numbers, then one row per course with its
 * attendance rate as a bar, lowest first, so problems stand out.
 */
export default function UniversityOverviewPage() {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getUniversityOverview()
      .then((data) => !cancelled && setOverview(data))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <section>
        <h2>Universiteti</h2>
        <p role="alert" className="alert alert-error">
          {error}
        </p>
      </section>
    );
  }
  if (!overview) return <p className="muted">Duke ngarkuar…</p>;

  const { courses } = overview;
  const sum = (key) => courses.reduce((total, c) => total + c[key], 0);
  // Lowest rate first; courses without closed sessions at the end.
  const ranked = [...courses].sort((a, b) => (a.attendanceRate ?? 101) - (b.attendanceRate ?? 101));

  return (
    <section className="rp-page">
      <h2>Universiteti</h2>

      <div className="rp-tiles">
        <div className="card rp-tile">
          <span className="rp-tile-label">Prezenca mesatare</span>
          <span className="rp-tile-value">{formatRate(overview.attendanceRate)}</span>
        </div>
        <div className="card rp-tile">
          <span className="rp-tile-label">Lëndë</span>
          <span className="rp-tile-value">{courses.length}</span>
        </div>
        <div className="card rp-tile">
          <span className="rp-tile-label">Afër limitit</span>
          <span className="rp-tile-value">{sum('studentsWarning')}</span>
        </div>
        <div className="card rp-tile">
          <span className="rp-tile-label">Mbi limitin</span>
          <span className="rp-tile-value">{sum('studentsOverLimit')}</span>
        </div>
      </div>

      <section className="card">
        <h3 className="rp-card-title">Prezenca sipas lëndës</h3>
        <p className="muted rp-card-sub">Lëndët me prezencë më të ulët janë të parat. Vetëm seancat e mbyllura.</p>
        {courses.length === 0 ? (
          <p className="muted">Nuk ka lëndë.</p>
        ) : (
          <div className="table-wrap">
            <table className="rp-table">
              <thead>
                <tr>
                  <th>Lënda</th>
                  <th>Prezenca</th>
                  <th>Studentë në rrezik</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((c) => (
                  <tr key={c.courseId}>
                    <td className="rp-course-cell">
                      <strong>{c.courseCode}</strong> {c.courseName}
                      <div className="muted rp-small">
                        {[...c.professors, `${c.students} studentë`, `${c.closedSessions} seanca`].join(' · ')}
                      </div>
                    </td>
                    <td>
                      <CourseRateBar rate={c.attendanceRate} />
                    </td>
                    <td>
                      <div className="rp-risk">
                        {c.studentsOverLimit > 0 && <span className="badge badge-danger">{c.studentsOverLimit} mbi limitin</span>}
                        {c.studentsWarning > 0 && <span className="badge badge-warn">{c.studentsWarning} afër limitit</span>}
                        {c.studentsOverLimit + c.studentsWarning === 0 && <span className="muted">Asnjë</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
