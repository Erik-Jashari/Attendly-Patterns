import { SessionStatus, minutesAttended } from '@attendly/shared';
import { useMarkedStudents } from './useMarkedStudents.js';

/**
 * Who scanned on the way out and how long they stayed. It never changes attendance by itself; the professor
 * decides about the others.
 */
export default function CheckOutPanel({ session }) {
  const { marked, error } = useMarkedStudents(session.id);
  const open = session.status === SessionStatus.OPEN;
  const left = marked?.filter(({ record }) => record.leftAt) ?? [];
  const staying = marked?.filter(({ record }) => !record.leftAt) ?? [];

  return (
    <div className="ps-check">
      <h3>Skanimi në dalje</h3>
      {error && <p className="alert alert-error">{error}</p>}
      {open && <p className="muted">Kush largohet, skanon përsëri kodin. Në fund lëreni kodin në ekran dhe mbylleni seancën pasi të kenë skanuar.</p>}
      {marked && (
        <p>
          Skanuan në dalje: <strong>{left.length}</strong> nga {marked.length}
        </p>
      )}
      {left.length > 0 && (
        <ul className="ps-check-missing">
          {left.map(({ student, record }) => {
            const minutes = minutesAttended(record, session.startTime);
            return (
              <li key={student.id}>
                {student.firstName} {student.lastName}
                {minutes !== null && <span className="muted"> · qëndroi {minutes} min</span>}
              </li>
            );
          })}
        </ul>
      )}
      {!open && staying.length > 0 && (
        <>
          <p className="muted">Nuk skanuan në dalje:</p>
          <ul className="ps-check-missing">
            {staying.map(({ student }) => (
              <li key={student.id}>
                {student.firstName} {student.lastName}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
