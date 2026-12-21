import { LimitStatus } from '@attendly/shared';
import { LIMIT_TEXT } from './labels.js';

const BADGE = { [LimitStatus.WARNING]: 'badge badge-warn', [LimitStatus.OVER_LIMIT]: 'badge badge-danger' };

/** What is left before the limit, in words. */
function remainingText({ remaining }) {
  if (remaining < 0) return `${-remaining} mbi limitin`;
  if (remaining === 0) return 'Asnjë';
  return String(remaining);
}

/**
 * The course's students near or over the absence limit, most urgent first (the order comes
 * from the server). The state is always written out, never shown by colour alone.
 * @param {{ atRisk: { maxAbsences: number, students: Array<object> } }} props
 */
export default function AtRiskTable({ atRisk }) {
  if (atRisk.students.length === 0) {
    return <p className="muted">Asnjë student nuk është afër limitit të mungesave.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="rp-table">
        <thead>
          <tr>
            <th>Nr.</th>
            <th>Studenti</th>
            <th>Mungesa të paarsyetuara</th>
            <th>Të mbetura</th>
            <th>Gjendja</th>
          </tr>
        </thead>
        <tbody>
          {atRisk.students.map((s) => (
            <tr key={s.studentId}>
              <td>{s.studentNumber}</td>
              <td>{s.fullName}</td>
              <td>
                {s.unexcusedAbsences} / {atRisk.maxAbsences}
              </td>
              <td>{remainingText(s)}</td>
              <td>
                <span className={BADGE[s.limitStatus]}>{LIMIT_TEXT[s.limitStatus]}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
