import { WEEKDAY_SHORT } from '@attendly/shared';
import { useState } from 'react';
import { RAMP, rampFor } from './chart-style.js';
import { formatRate } from './labels.js';

const pad = (n) => String(n).padStart(2, '0');

/**
 * Attendance by weekday (rows) and start hour (columns): darker blue = higher attendance.
 * Monday to Friday are always shown; the weekend only when it had sessions. Hovering or
 * focusing a cell shows its numbers below the grid.
 * @param {{ cells: Array<{ weekday: number, hour: number, sessions: number, attendanceRate: number | null }> }} props
 */
export default function AttendanceHeatmap({ cells }) {
  const [active, setActive] = useState(null);
  if (cells.length === 0) return <p className="muted">Ende nuk ka seanca të mbyllura.</p>;

  const hours = cells.map((c) => c.hour);
  const columns = [];
  for (let h = Math.min(...hours); h <= Math.max(...hours); h += 1) columns.push(h);
  const rows = [0, 1, 2, 3, 4, 5, 6].filter((d) => d < 5 || cells.some((c) => c.weekday === d));
  const byKey = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c]));
  const describe = (c) =>
    `${WEEKDAY_SHORT[c.weekday]} ${pad(c.hour)}:00 · ${c.sessions} ${c.sessions === 1 ? 'seancë' : 'seanca'} · prezenca ${formatRate(c.attendanceRate)}`;

  return (
    <div>
      <div className="rp-heatmap-scroll">
        <div className="rp-heatmap" style={{ gridTemplateColumns: `48px repeat(${columns.length}, minmax(48px, 120px))` }}>
          <span />
          {columns.map((h) => (
            <span key={h} className="rp-heatmap-hour">
              {pad(h)}:00
            </span>
          ))}
          {rows.map((d) => (
            <div key={d} className="rp-heatmap-row">
              <span className="rp-heatmap-day">{WEEKDAY_SHORT[d]}</span>
              {columns.map((h) => {
                const cell = byKey.get(`${d}-${h}`);
                if (!cell) return <span key={h} className="rp-heatmap-empty" />;
                const style = cell.attendanceRate === null ? { background: '#eef0f3' } : rampFor(cell.attendanceRate);
                return (
                  <button
                    key={h}
                    type="button"
                    className="rp-heatmap-cell"
                    style={style}
                    aria-label={describe(cell)}
                    onMouseEnter={() => setActive(cell)}
                    onMouseLeave={() => setActive(null)}
                    onFocus={() => setActive(cell)}
                    onBlur={() => setActive(null)}
                  >
                    {cell.attendanceRate === null ? '–' : Math.round(cell.attendanceRate)}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="rp-heatmap-footer">
        <span className="rp-heatmap-readout" aria-live="polite">
          {active ? describe(active) : 'Kaloni mbi një kuti për detajet (vlerat janë në %).'}
        </span>
        <span className="rp-legend" aria-hidden="true">
          0%
          <span className="rp-legend-ramp" style={{ background: `linear-gradient(to right, ${RAMP.join(', ')})` }} />
          100%
        </span>
      </div>
    </div>
  );
}
