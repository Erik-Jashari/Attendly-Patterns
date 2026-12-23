import { AttendanceStatus, SessionEventType, SessionStatus } from '@attendly/shared';
import { useCallback, useState } from 'react';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import { getSessionRoster } from '../attendance/attendance-api.js';
import { formatCountdown, secondCheckPhase, useNow } from './second-check.js';
import { getSecondCheck, startSecondCheck } from './sessions-api.js';

/**
 * The surprise second check of the open session: start it now, and see who scanned again.
 * It never changes attendance by itself; the professor decides about the missing ones.
 */
export default function SecondCheckPanel({ session, onStarted }) {
  const sessionId = session.id;
  const now = useNow();
  const current = secondCheckPhase(session.secondCheckAt, now);
  // On a closed session nobody can scan any more, whatever the clock says.
  const phase = session.status === SessionStatus.OPEN ? current.phase : 'over';
  const { secondsLeft } = current;
  const [data, setData] = useState(null); // { roster, confirmed: Set<studentId> }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const [roster, check] = await Promise.all([getSessionRoster(sessionId), getSecondCheck(sessionId)]);
      setData({ roster, confirmed: new Set(check.studentIds) });
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [sessionId]);

  useSessionEvents(sessionId, {
    onConnected: load,
    onEvent: (type) => {
      if (type === SessionEventType.SECOND_CHECK || type === SessionEventType.ATTENDANCE) load();
    },
  });

  async function start() {
    setBusy(true);
    setError(null);
    try {
      await startSecondCheck(sessionId);
      await onStarted();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  // Only students marked as there are asked to scan again.
  const marked =
    data?.roster.filter(
      ({ record }) => record?.status === AttendanceStatus.PRESENT || record?.status === AttendanceStatus.LATE,
    ) ?? [];
  const missing = marked.filter(({ student }) => !data.confirmed.has(student.id));

  return (
    <div className="ps-check">
      <h3>Kontrolli i dytë</h3>
      {error && <p className="alert alert-error">{error}</p>}
      {phase === 'waiting' && (
        <>
          <p className="muted">Nis vetë në një çast të rastësishëm të orës.</p>
          <button type="button" className="btn-secondary" disabled={busy} onClick={start}>
            Nise tani
          </button>
        </>
      )}
      {phase === 'running' && (
        <p className="alert alert-warn">
          Studentët duhet të skanojnë përsëri. Mbaron pas {formatCountdown(secondsLeft)}.
        </p>
      )}
      {phase !== 'waiting' && data && (
        <>
          <p>
            Konfirmuan: <strong>{marked.length - missing.length}</strong> nga {marked.length}
          </p>
          {missing.length > 0 && (
            <>
              <p className="muted">{phase === 'over' ? 'Nuk konfirmuan:' : 'Ende pa konfirmuar:'}</p>
              <ul className="ps-check-missing">
                {missing.map(({ student }) => (
                  <li key={student.id}>
                    {student.firstName} {student.lastName}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
