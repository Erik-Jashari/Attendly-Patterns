import { ScanRejectLabels, SessionEventType } from '@attendly/shared';
import { useState } from 'react';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import { getFlaggedAttempts } from './attendance-api.js';

function formatTime(value) {
  const d = new Date(value);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Scan attempts of the session that look like cheating: a phone already registered to another
 * student, the student's account on another phone, a scan from outside the room, or a banned student.
 * Shown only when there is at least one. Reloads when the server reports a new one (live events).
 */
export default function FlaggedAttemptsPanel({ sessionId }) {
  const [attempts, setAttempts] = useState([]);

  async function load() {
    try {
      setAttempts(await getFlaggedAttempts(sessionId));
    } catch {
      // The roster above already shows connection errors.
    }
  }

  useSessionEvents(sessionId, {
    onConnected: load,
    onEvent: (type) => {
      if (type === SessionEventType.FLAGGED) load();
    },
  });

  if (attempts.length === 0) return null;

  return (
    <section className="la-flagged" aria-label="Tentativa të dyshimta">
      <h4 className="la-heading">⚠ Tentativa të dyshimta ({attempts.length})</h4>
      <ul className="la-list">
        {attempts.map((a) => (
          <li key={a.id} className="la-row">
            <div className="la-name">
              {a.student.firstName} {a.student.lastName}
              <span className="muted la-origin">
                {' · '}
                {formatTime(a.createdAt)}
                {a.distanceMeters != null && ` · ${Math.round(a.distanceMeters)} m larg lokacionit`}
              </span>
            </div>
            <span className="badge badge-danger">{ScanRejectLabels[a.reason] ?? a.reason}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
