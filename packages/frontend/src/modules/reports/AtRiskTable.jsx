import { LIMIT_BADGE, LIMIT_TEXT } from './labels.js';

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
            <th>Studenti</th>
            <th>Mungesa</th>
            <th>Gjendja</th>
          </tr>
        </thead>
        <tbody>
          {atRisk.students.map((s) => (
            <tr key={s.studentId}>
              <td>
                {s.fullName}
                <div className="muted rp-small">{[s.studentNumber, s.group?.name].filter(Boolean).join(' · ')}</div>
              </td>
              <td>
                {s.unexcusedAbsences} / {atRisk.maxAbsences}
              </td>
              <td>
                <span className={LIMIT_BADGE[s.limitStatus]}>{LIMIT_TEXT[s.limitStatus]}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
