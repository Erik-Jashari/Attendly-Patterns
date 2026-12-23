import { ReviewStatus, RiskReasonLabels } from '@attendly/shared';
import { useState } from 'react';
import { reviewRecord } from './attendance-api.js';

/**
 * Scans the risk score sent to the professor, with the reasons. Each counts as present until it is
 * rejected (then the student is absent, and a note is required).
 * Shown only when there is at least one.
 */
export default function ReviewPanel({ rows, onReviewed }) {
  if (rows.length === 0) return null;
  return (
    <section className="la-review" aria-label="Skanime për shqyrtim">
      <h4 className="la-heading">Për shqyrtim ({rows.length})</h4>
      <ul className="la-list">
        {rows.map((row) => (
          <ReviewRow key={row.record.id} row={row} onReviewed={onReviewed} />
        ))}
      </ul>
    </section>
  );
}

function ReviewRow({ row: { student, record }, onReviewed }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function decide(decision, text) {
    setBusy(true);
    setError(null);
    try {
      await reviewRecord(record.id, decision, text);
      await onReviewed();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function handleReject(event) {
    event.preventDefault();
    decide(ReviewStatus.REJECTED, note.trim());
  }

  return (
    <li className="la-row">
      <div className="la-name">
        {student.firstName} {student.lastName}
        <div className="muted la-origin">
          {record.riskReasons.map((reason) => RiskReasonLabels[reason] ?? reason).join(' · ')} ({record.riskScore} pikë)
        </div>
      </div>
      {!rejecting && (
        <div className="la-actions">
          <button type="button" className="btn-ok la-small" disabled={busy} onClick={() => decide(ReviewStatus.CONFIRMED)}>
            Konfirmo
          </button>
          <button type="button" className="btn-secondary la-small" disabled={busy} onClick={() => setRejecting(true)}>
            Refuzo
          </button>
        </div>
      )}
      {rejecting && (
        <form className="la-editor" onSubmit={handleReject}>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Shënim (i detyrueshëm), p.sh. nuk ishte në sallë"
            aria-label="Shënim"
            minLength={3}
            maxLength={300}
            required
          />
          <button type="submit" className="la-small" disabled={busy || note.trim().length < 3}>
            Shëno mungesë
          </button>
          <button type="button" className="btn-secondary la-small" disabled={busy} onClick={() => setRejecting(false)}>
            Anulo
          </button>
        </form>
      )}
      {error && <p className="alert alert-error la-editor-error">{error}</p>}
    </li>
  );
}
