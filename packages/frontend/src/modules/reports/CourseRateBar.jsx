import { SERIES } from './chart-style.js';
import { formatRate } from './labels.js';

/** An attendance rate as a small bar (0–100%) with its number; "–" while there are no closed sessions. */
export default function CourseRateBar({ rate }) {
  if (rate === null || rate === undefined) return <span className="muted">–</span>;
  return (
    <div className="rp-rate">
      <span className="rp-rate-track" aria-hidden="true">
        <span className="rp-rate-fill" style={{ width: `${rate}%`, background: SERIES }} />
      </span>
      <span className="rp-num">{formatRate(rate)}</span>
    </div>
  );
}
