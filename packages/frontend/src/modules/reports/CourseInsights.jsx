import { useEffect, useState } from 'react';
import AtRiskTable from './AtRiskTable.jsx';
import AttendanceHeatmap from './AttendanceHeatmap.jsx';
import { formatRate } from './labels.js';
import { getAtRiskStudents, getCourseTrends } from './reports-api.js';
import TrendsChart from './TrendsChart.jsx';

/**
 * The course's dashboard under the report form: students at risk, the weekly trend and the
 * weekday × hour heatmap, over every closed session up to today.
 * ReportsPage renders it with key={courseId}, so choosing another course starts it fresh.
 * @param {{ courseId: string }} props
 */
export default function CourseInsights({ courseId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getCourseTrends(courseId), getAtRiskStudents(courseId)])
      .then(([trends, atRisk]) => !cancelled && setData({ trends, atRisk }))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  if (error) {
    return (
      <p role="alert" className="alert alert-error">
        {error}
      </p>
    );
  }
  if (!data) return <p className="muted">Duke ngarkuar prirjet…</p>;

  const { trends, atRisk } = data;
  return (
    <div className="rp-insights">
      <section className="card">
        <h3 className="rp-card-title">Studentët afër ose mbi limitin</h3>
        <p className="muted rp-card-sub">Limiti i lëndës: {atRisk.maxAbsences} mungesa të paarsyetuara.</p>
        <AtRiskTable atRisk={atRisk} />
      </section>

      <section className="card">
        <h3 className="rp-card-title">Prirja javore e prezencës</h3>
        <p className="muted rp-card-sub">
          Të gjitha seancat e mbyllura deri sot · mesatarja <strong>{formatRate(trends.attendanceRate)}</strong>
        </p>
        <TrendsChart weeks={trends.weeks} />
      </section>

      <section className="card">
        <h3 className="rp-card-title">Prezenca sipas ditës dhe orës</h3>
        <p className="muted rp-card-sub">Sa më e errët kutia, aq më e lartë prezenca.</p>
        <AttendanceHeatmap cells={trends.heatmap} />
      </section>
    </div>
  );
}
