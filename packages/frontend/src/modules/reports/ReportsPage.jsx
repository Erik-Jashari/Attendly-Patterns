import { useEffect, useState } from 'react';
import CourseInsights from './CourseInsights.jsx';
import CourseReportPanel from './CourseReportPanel.jsx';
import { getMyCourses } from './reports-api.js';
import './reports.css';

/**
 * The professor's report page (FR-10, FR-11). The course chosen at the top applies to the whole page:
 * first its overview (CourseInsights), then the detailed report for a period, with the downloads
 * (CourseReportPanel).
 */
export default function ReportsPage() {
  const [courses, setCourses] = useState(null);
  const [courseId, setCourseId] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getMyCourses()
      .then((list) => {
        if (cancelled) return;
        setCourses(list);
        if (list.length > 0) setCourseId(list[0].id);
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="rp-page">
      <header className="rp-header">
        <h2>Raportet e prezencës</h2>
        {courses?.length > 0 && (
          <label className="rp-course">
            Lënda
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} – {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {error && (
        <p role="alert" className="alert alert-error">
          {error}
        </p>
      )}
      {courses === null && !error && <p className="muted">Duke ngarkuar lëndët…</p>}
      {courses?.length === 0 && <p className="muted">Nuk jepni asnjë lëndë.</p>}

      {/* key: another course starts both parts fresh (no numbers of the previous course). */}
      {courseId && <CourseInsights key={`insights-${courseId}`} courseId={courseId} />}
      {courseId && <CourseReportPanel key={`report-${courseId}`} courseId={courseId} />}
    </section>
  );
}
