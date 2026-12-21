import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS, GRID, SERIES, TICK } from './chart-style.js';
import { formatRate } from './labels.js';
import { getUniversityOverview } from './reports-api.js';
import './reports.css';

/** Hover card of one course. */
function CourseTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const c = payload[0].payload;
  return (
    <div className="rp-tooltip">
      <strong>
        {c.courseCode} – {c.courseName}
      </strong>
      <span>Prezenca: {formatRate(c.attendanceRate)}</span>
      <span className="muted">
        {c.students} studentë · {c.closedSessions} seanca · {c.studentsOverLimit} mbi limitin
      </span>
    </div>
  );
}

/**
 * The admin's university overview (Phase 6): headline numbers, the attendance rate of each
 * course (lowest first, so problems stand out) and the full table.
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
  const ranked = courses.filter((c) => c.attendanceRate !== null).sort((a, b) => a.attendanceRate - b.attendanceRate);

  return (
    <section className="rp-page">
      <h2>Universiteti</h2>
      <p className="muted">Të gjitha lëndët, vetëm seancat e mbyllura deri sot.</p>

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

      {ranked.length > 0 && (
        <section className="card">
          <h3 className="rp-card-title">Prezenca sipas lëndës</h3>
          <div className="rp-chart" role="img" aria-label="Përqindja e prezencës për çdo lëndë">
            <ResponsiveContainer width="100%" height={48 + ranked.length * 32}>
              <BarChart data={ranked} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 8 }}>
                <CartesianGrid horizontal={false} stroke={GRID} />
                <XAxis
                  type="number"
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={TICK}
                  tickLine={false}
                  axisLine={{ stroke: AXIS }}
                />
                <YAxis type="category" dataKey="courseCode" tick={TICK} tickLine={false} axisLine={false} width={72} />
                <Tooltip content={<CourseTooltip />} cursor={{ fill: 'rgba(36, 64, 130, 0.06)' }} />
                <Bar dataKey="attendanceRate" fill={SERIES} radius={[0, 4, 4, 0]} barSize={16} isAnimationActive={false}>
                  <LabelList dataKey="attendanceRate" position="right" formatter={(v) => `${v}%`} fill="#3e3e3e" fontSize={12} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className="card">
        <h3 className="rp-card-title">Të gjitha lëndët</h3>
        {courses.length === 0 ? (
          <p className="muted">Nuk ka lëndë.</p>
        ) : (
          <div className="table-wrap">
            <table className="rp-table">
              <thead>
                <tr>
                  <th>Kodi</th>
                  <th>Lënda</th>
                  <th>Profesorët</th>
                  <th>Studentë</th>
                  <th>Seanca</th>
                  <th>Prezenca</th>
                  <th>Afër limitit</th>
                  <th>Mbi limitin</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((c) => (
                  <tr key={c.courseId}>
                    <td>{c.courseCode}</td>
                    <td>{c.courseName}</td>
                    <td>{c.professors.join(', ') || '–'}</td>
                    <td>{c.students}</td>
                    <td>{c.closedSessions}</td>
                    <td>{formatRate(c.attendanceRate)}</td>
                    <td>{c.studentsWarning > 0 ? <span className="badge badge-warn">{c.studentsWarning}</span> : 0}</td>
                    <td>
                      {c.studentsOverLimit > 0 ? <span className="badge badge-danger">{c.studentsOverLimit}</span> : 0}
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
