import { LimitStatus } from '@attendly/shared';
import { useEffect, useState } from 'react';
import AtRiskTable from './AtRiskTable.jsx';
import AttendanceHeatmap from './AttendanceHeatmap.jsx';
import { formatRate } from './labels.js';
import { getAtRiskStudents, getCourseTrends, getScanPairs } from './reports-api.js';
import ScanPairsTable from './ScanPairsTable.jsx';
import TrendsChart from './TrendsChart.jsx';

/**
 * The course's overview for the professor's groups, over every closed session up to today: four headline numbers, then the
 * weekly trend next to the students at risk. The weekday × hour heatmap and the students who always scan
 * together are collapsed at the end.
 * ReportsPage renders it with key={courseId}, so choosing another course starts it fresh.
 * @param {{ courseId: string }} props
 */
export default function CourseInsights({ courseId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getCourseTrends(courseId), getAtRiskStudents(courseId), getScanPairs(courseId)])
      .then(([trends, atRisk, { pairs }]) => !cancelled && setData({ trends, atRisk, pairs }))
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

  const { trends, atRisk, pairs } = data;
  const count = (status) => atRisk.students.filter((s) => s.limitStatus === status).length;
  const tiles = [
    { label: 'Prezenca mesatare', value: formatRate(trends.attendanceRate) },
    { label: 'Seanca të mbyllura', value: trends.weeks.reduce((total, w) => total + w.sessions, 0) },
    { label: 'Studentë afër limitit', value: count(LimitStatus.WARNING) },
    { label: 'Studentë mbi limitin', value: count(LimitStatus.OVER_LIMIT) },
  ];

  return (
    <>
      <div className="rp-tiles">
        {tiles.map(({ label, value }) => (
          <div key={label} className="card rp-tile">
            <span className="rp-tile-label">{label}</span>
            <span className="rp-tile-value">{value}</span>
          </div>
        ))}
      </div>

      <div className="rp-columns">
        <section className="card">
          <h3 className="rp-card-title">Prezenca sipas javëve</h3>
          <p className="muted rp-card-sub">Të gjitha seancat e mbyllura deri sot.</p>
          <TrendsChart weeks={trends.weeks} />
        </section>

        <section className="card">
          <h3 className="rp-card-title">Studentët në rrezik</h3>
          <p className="muted rp-card-sub">
            {atRisk.maxAbsences === null
              ? 'Nuk keni limit mungesash për këtë lëndë.'
              : `Lejohen ${atRisk.maxAbsences} mungesa të paarsyetuara.`}
          </p>
          <AtRiskTable atRisk={atRisk} />
        </section>
      </div>

      <details className="card rp-more">
        <summary>Prezenca sipas ditës dhe orës</summary>
        <p className="muted rp-card-sub">Sa më e errët kutia, aq më e lartë prezenca.</p>
        <AttendanceHeatmap cells={trends.heatmap} />
      </details>

      <details className="card rp-more">
        <summary>Skanojnë gjithmonë bashkë ({pairs.length})</summary>
        <p className="muted rp-card-sub">
          Çifte që skanojnë brenda 10 sekondash pothuajse në çdo seancë. Nuk është provë: edhe shokët që ulen bashkë
          skanojnë njëkohësisht.
        </p>
        <ScanPairsTable pairs={pairs} />
      </details>
    </>
  );
}
