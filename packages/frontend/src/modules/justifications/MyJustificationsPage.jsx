import {
  AttendanceStatus,
  JUSTIFICATION_DOCUMENT,
  JUSTIFICATION_REASON_MAX,
  JUSTIFICATION_REASON_MIN,
  JustificationStatus,
} from '@attendly/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  formatDateTime,
  formatDay,
  formatTime,
  getMyAbsences,
  openDocument,
  submitJustification,
} from './justifications-api.js';
import './justifications.css';

const STATUS = {
  [JustificationStatus.PENDING]: { text: 'Në pritje', badge: 'badge-warn' },
  [JustificationStatus.APPROVED]: { text: 'E pranuar', badge: 'badge-ok' },
  [JustificationStatus.REJECTED]: { text: 'E refuzuar', badge: 'badge-danger' },
};

/** The student's "Arsyetimet": every absence, with a "Justify" button while the deadline is open. */
export default function MyJustificationsPage() {
  const [absences, setAbsences] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [formFor, setFormFor] = useState(null); // recordId of the open form

  const load = useCallback(async () => {
    try {
      setAbsences(await getMyAbsences());
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getMyAbsences()
      .then((list) => !cancelled && setAbsences(list))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmitted() {
    setFormFor(null);
    setMessage('Arsyetimi u dërgua. Profesori do të njoftohet.');
    await load();
  }

  return (
    <section className="jf">
      <h2>Arsyetimet</h2>
      <p className="muted">
        Një mungesë mund të arsyetohet brenda afatit të lëndës. Mund të bashkëngjitni një dokument (PDF, JPG ose PNG, deri në 5 MB).
      </p>

      {message && (
        <p role="status" className="alert alert-ok">
          {message}
        </p>
      )}
      {error && <p className="alert alert-error">{error}</p>}
      {absences === null && !error && <p className="muted">Duke ngarkuar…</p>}
      {absences?.length === 0 && <p className="muted">Nuk keni mungesa. 🎉</p>}

      <ul className="jf-list">
        {absences?.map((absence) => (
          <li key={absence.recordId} className="card jf-card">
            <div className="jf-row">
              <div>
                <div className="jf-title">
                  <strong>{absence.course.code}</strong> {absence.course.name}
                </div>
                <div className="muted">
                  {formatDay(absence.date)} · ora {formatTime(absence.startTime)}
                </div>
              </div>
              <div className="jf-actions">
                {absence.status === AttendanceStatus.EXCUSED ? (
                  <span className="badge badge-info">E arsyetuar</span>
                ) : absence.status === AttendanceStatus.ABSENT ? (
                  <span className="badge badge-danger">Mungesë</span>
                ) : null}
                {absence.canJustify && formFor !== absence.recordId && (
                  <button
                    type="button"
                    className="btn-ok"
                    onClick={() => {
                      setMessage(null);
                      setFormFor(absence.recordId);
                    }}
                  >
                    Arsyeto
                  </button>
                )}
              </div>
            </div>

            {absence.canJustify && formFor !== absence.recordId && (
              <p className="muted jf-deadline">Afati: deri më {formatDateTime(new Date(new Date(absence.deadline).getTime() - 60_000))}</p>
            )}
            {!absence.canJustify && !absence.justification && absence.status === AttendanceStatus.ABSENT && (
              <p className="muted jf-deadline">Afati për arsyetim ka kaluar.</p>
            )}

            {formFor === absence.recordId && (
              <JustificationForm recordId={absence.recordId} onDone={handleSubmitted} onCancel={() => setFormFor(null)} />
            )}

            {absence.justification && <JustificationSummary justification={absence.justification} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the student sent and what the professor decided. */
function JustificationSummary({ justification }) {
  const status = STATUS[justification.status];
  const [error, setError] = useState(null);
  return (
    <div className="jf-summary">
      <div className="jf-row">
        <span>
          Arsyetimi i dërguar më {formatDateTime(justification.submittedAt)}
        </span>
        <span className={`badge ${status.badge}`}>{status.text}</span>
      </div>
      <blockquote className="jf-reason">{justification.reason}</blockquote>
      {justification.hasDocument && (
        <button
          type="button"
          className="btn-secondary jf-small"
          onClick={() => openDocument(justification.id).catch((err) => setError(err.message))}
        >
          Shiko dokumentin
        </button>
      )}
      {justification.reviewComment && (
        <p className="jf-comment">
          <strong>Komenti i profesorit:</strong> {justification.reviewComment}
        </p>
      )}
      {error && <p className="alert alert-error">{error}</p>}
    </div>
  );
}

function JustificationForm({ recordId, onDone, onCancel }) {
  const [reason, setReason] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const length = reason.trim().length;

  function handleFile(event) {
    const chosen = event.target.files?.[0] ?? null;
    setError(null);
    if (chosen && chosen.size > JUSTIFICATION_DOCUMENT.maxBytes) {
      setError('Dokumenti duhet të jetë deri në 5 MB.');
      event.target.value = '';
      setFile(null);
      return;
    }
    setFile(chosen);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await submitJustification(recordId, reason.trim(), file);
      await onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form className="jf-form" onSubmit={handleSubmit}>
      <label>
        Arsyeja
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          minLength={JUSTIFICATION_REASON_MIN}
          maxLength={JUSTIFICATION_REASON_MAX}
          placeholder="P.sh. isha i sëmurë dhe kam raport mjekësor."
          required
        />
        <span className="muted jf-hint">
          {length < JUSTIFICATION_REASON_MIN
            ? `Të paktën ${JUSTIFICATION_REASON_MIN} shkronja`
            : `${length} / ${JUSTIFICATION_REASON_MAX}`}
        </span>
      </label>
      <label>
        Dokumenti (opsional)
        <input type="file" accept={JUSTIFICATION_DOCUMENT.accept} onChange={handleFile} />
      </label>
      {error && <p className="alert alert-error">{error}</p>}
      <div className="jf-actions">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
          Anulo
        </button>
        <button type="submit" className="btn-ok" disabled={busy || length < JUSTIFICATION_REASON_MIN}>
          {busy ? 'Duke dërguar…' : 'Dërgo arsyetimin'}
        </button>
      </div>
    </form>
  );
}
