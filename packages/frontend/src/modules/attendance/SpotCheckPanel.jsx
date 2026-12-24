import { SessionStatus } from '@attendly/shared';
import { useState } from 'react';
import { answerSpotCheck, pickSpotCheck } from './attendance-api.js';
import { useMarkedStudents } from './useMarkedStudents.js';

/**
 * The name check: Attendly picks a few marked students, the professor calls them and says who answered.
 * Who does not answer is marked absent, with a note.
 */
export default function SpotCheckPanel({ session }) {
  const { marked, error: loadError, reload } = useMarkedStudents(session.id);
  const [names, setNames] = useState(null); // the names to call now; null = pick first, [] = nobody left to pick
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const open = session.status === SessionStatus.OPEN;
  const answered = marked?.filter(({ record }) => record.calledAt).length ?? 0;

  async function run(action) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  const pick = () => run(async () => setNames(await pickSpotCheck(session.id)));

  const answer = ({ recordId, student }, isHere) => {
    const name = `${student.firstName} ${student.lastName}`;
    if (!isHere && !window.confirm(`${name} nuk u përgjigj? Do të shënohet mungues.`)) return;
    run(async () => {
      await answerSpotCheck(recordId, isHere);
      const rest = names.filter((entry) => entry.recordId !== recordId);
      setNames(rest.length > 0 ? rest : null);
      await reload();
    });
  };

  return (
    <div className="ps-check">
      <h3>Kontrolli me emra</h3>
      {(error ?? loadError) && <p className="alert alert-error">{error ?? loadError}</p>}
      {answered > 0 && (
        <p>
          U përgjigjën: <strong>{answered}</strong>
        </p>
      )}
      {!open && answered === 0 && marked && <p className="muted">Askush nuk u përgjigj në një kontroll me emra.</p>}
      {open && names?.length > 0 && (
        <ul className="la-list">
          {names.map((entry) => (
            <li key={entry.recordId} className="la-row">
              <strong className="la-name">
                {entry.student.firstName} {entry.student.lastName}
              </strong>
              <div className="la-actions">
                <button type="button" className="btn-ok la-small" disabled={busy} onClick={() => answer(entry, true)}>
                  Këtu
                </button>
                <button type="button" className="btn-danger la-small" disabled={busy} onClick={() => answer(entry, false)}>
                  Nuk u përgjigj
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && !names?.length && (
        <>
          <p className="muted">
            {names
              ? 'Nuk ka më emra për t’u thirrur: kush ka skanuar, është përgjigjur ose ka dalë.'
              : 'Attendly zgjedh disa nga ata që kanë skanuar. Thirrini me zë.'}
          </p>
          <button type="button" className="btn-secondary" disabled={busy || !marked?.length} onClick={pick}>
            Zgjidh emra
          </button>
        </>
      )}
    </div>
  );
}
