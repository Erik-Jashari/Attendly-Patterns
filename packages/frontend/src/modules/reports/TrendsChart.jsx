import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS, GRID, SERIES, TICK } from './chart-style.js';
import { formatDate, formatRate } from './labels.js';

/** Hover card of one week. */
function WeekTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const week = payload[0].payload;
  return (
    <div className="rp-tooltip">
      <strong>Java nga {formatDate(week.weekStart)}</strong>
      <span>Prezenca: {formatRate(week.attendanceRate)}</span>
      <span className="muted">
        {week.sessions} {week.sessions === 1 ? 'seancë' : 'seanca'} · {week.present} prezent · {week.late} vonë ·{' '}
        {week.absent} mungesa · {week.excused} arsyetuar
      </span>
    </div>
  );
}

/**
 * Weekly attendance rate of a course (one line, 0–100 %), with the same numbers as a table
 * for those who cannot read the chart.
 * @param {{ weeks: Array<object> }} props
 */
export default function TrendsChart({ weeks }) {
  if (weeks.length === 0) return <p className="muted">Ende nuk ka seanca të mbyllura.</p>;
  const data = weeks.map((w) => ({ ...w, label: formatDate(w.weekStart).slice(0, 5) }));

  return (
    <>
      <div className="rp-chart" role="img" aria-label="Përqindja e prezencës sipas javëve">
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={data} margin={{ top: 12, right: 20, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={{ stroke: AXIS }} padding={{ left: 20, right: 20 }} />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(v) => `${v}%`}
              tick={TICK}
              tickLine={false}
              axisLine={false}
              width={44}
            />
            <Tooltip content={<WeekTooltip />} cursor={{ stroke: '#9ca3af', strokeDasharray: '3 3' }} />
            <Line
              type="linear"
              dataKey="attendanceRate"
              stroke={SERIES}
              strokeWidth={2}
              dot={{ r: 4, fill: SERIES, stroke: '#fff', strokeWidth: 2 }}
              activeDot={{ r: 6, stroke: '#fff', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <details className="rp-details">
        <summary>Shfaq si tabelë</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Java nga</th>
                <th>Seanca</th>
                <th>Prezent</th>
                <th>Vonë</th>
                <th>Mungesa</th>
                <th>Arsyetuar</th>
                <th>Prezenca</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => (
                <tr key={w.weekStart}>
                  <td>{formatDate(w.weekStart)}</td>
                  <td>{w.sessions}</td>
                  <td>{w.present}</td>
                  <td>{w.late}</td>
                  <td>{w.absent}</td>
                  <td>{w.excused}</td>
                  <td>{formatRate(w.attendanceRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
