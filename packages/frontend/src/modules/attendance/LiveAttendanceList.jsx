import { AttendanceMethod, AttendanceStatus, MANUAL_STATUSES, ProximityLevel, ProximityLevelLabels, ReviewStatus, RiskReasonLabels, SessionEventType } from '@attendly/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import { changeRecord, getProximity, getSessionRoster, markStudent } from './attendance-api.js';
import FlaggedAttemptsPanel from './FlaggedAttemptsPanel.jsx';
import ReviewPanel from './ReviewPanel.jsx';
import './LiveAttendanceList.css';

/** Several changes close together (e.g. a class scanning at once) cause one reload. */
const RELOAD_DELAY_MS = 250;

const STATUS_TEXT = {
  [AttendanceStatus.PRESENT]: 'Prezent',
  [AttendanceStatus.LATE]: 'Vonë',
  [AttendanceStatus.ABSENT]: 'Mungon',
  [AttendanceStatus.EXCUSED]: 'I arsyetuar',
  [AttendanceStatus.COVERED]: 'Me grup tjetër',
};
const STATUS_BADGE = {
  [AttendanceStatus.PRESENT]: 'badge-ok',
  [AttendanceStatus.LATE]: 'badge-warn',
  [AttendanceStatus.ABSENT]: 'badge-danger',
  [AttendanceStatus.EXCUSED]: 'badge-info',
  [AttendanceStatus.COVERED]: 'badge-info',
};
const isMarked = (record) => record?.status === AttendanceStatus.PRESENT || record?.status === AttendanceStatus.LATE;

function formatTime(value) {
  const d = new Date(value);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** How the record was made, e.g. "09:04" for a scan ("09:04 – 10:28" with an exit scan) or "me dorë: Telefoni pa bateri". */
function origin(record) {
  if (record.method === AttendanceMethod.MANUAL) return `me dorë${record.note ? `: ${record.note}` : ''}`;
  if (record.method === AttendanceMethod.SYSTEM) return 'pa skanim';
  if (!record.scannedAt) return '';
  return formatTime(record.scannedAt) + (record.leftAt ? ` – ${formatTime(record.leftAt)}` : '');
}

/**
 * The students of a session for its professor: who has been marked (QR scan or by hand), who not yet,
 * and the scan attempts that look like cheating. The professor can mark a student or change a status;
 * both need a note and are recorded in the audit log.
 * The list reloads when the server reports a change (live events), not on a timer.
 * `onCountChange(n)` (optional) gets the number of marked students after every reload,
 * e.g. for the live counter of the projector view.
 */
export default function LiveAttendanceList({ sessionId, onCountChange }) {
  const [roster, setRoster] = useState(null);
  const [signals, setSignals] = useState(new Map()); // Bluetooth evidence by studentId
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // studentId of the open editor

  const load = useCallback(async () => {
    try {
      // The Bluetooth evidence is extra: the list must work without it.
      const [students, evidence] = await Promise.all([getSessionRoster(sessionId), getProximity(sessionId).catch(() => null)]);
      setRoster(students);
      if (evidence) setSignals(new Map(evidence.map((e) => [e.studentId, e])));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [sessionId]);

  const reloadTimer = useRef(null);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);
  function reloadSoon() {
    clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(load, RELOAD_DELAY_MS);
  }

  useSessionEvents(sessionId, {
    onConnected: load, // first load, and after a reconnect (changes may have been missed)
    onEvent: (type) => {
      if (type === SessionEventType.ATTENDANCE) reloadSoon();
    },
    onError: setError,
  });

  const marked = roster?.filter((row) => isMarked(row.record)) ?? [];
  const others = roster?.filter((row) => row.record && !isMarked(row.record)) ?? [];
  const unmarked = roster?.filter((row) => !row.record) ?? [];
  const toReview = marked.filter((row) => row.record.reviewStatus === ReviewStatus.PENDING);
  const markedCount = marked.length;

  useEffect(() => {
    if (roster) onCountChange?.(markedCount);
  }, [roster, markedCount, onCountChange]);

  async function save(row, status, note) {
    if (row.record) await changeRecord(row.record.id, status, note);
    else await markStudent(sessionId, row.student.id, status, note);
    setEditing(null);
    await load();
  }

  const renderRow = (row) => (
    <li key={row.student.id} className="la-row">
      <div className="la-name">
        {row.student.firstName} {row.student.lastName}
        {row.record && (
          <span className="muted la-origin">
            {' · '}
            {origin(row.record)}
          </span>
        )}
        {isMarked(row.record) && <RiskText record={row.record} />}
        {isMarked(row.record) && <SignalText signal={signals.get(row.student.id)} />}
      </div>
      <div className="la-actions">
        {row.record && <span className={`badge ${STATUS_BADGE[row.record.status]}`}>{STATUS_TEXT[row.record.status]}</span>}
        {row.record?.status !== AttendanceStatus.EXCUSED && editing !== row.student.id && (
          <button type="button" className="btn-secondary la-small" onClick={() => setEditing(row.student.id)}>
            {row.record ? 'Ndrysho' : 'Shëno'}
          </button>
        )}
      </div>
      {editing === row.student.id && (
        <RecordEditor row={row} onSave={(status, note) => save(row, status, note)} onCancel={() => setEditing(null)} />
      )}
    </li>
  );

  return (
    <div className="la">
      <h3>
        Të shënuar: {markedCount}
        {roster && <span className="muted"> / {roster.length}</span>}
      </h3>
      {error && <p className="alert alert-error">{error}</p>}
      {roster && markedCount === 0 && <p className="muted">Ende nuk ka skanuar asnjë student.</p>}
      <ReviewPanel rows={toReview} onReviewed={load} />
      <ul className="la-list">{marked.map(renderRow)}</ul>

      {others.length > 0 && (
        <>
          <h4 className="la-heading">Mungesa</h4>
          <ul className="la-list">{others.map(renderRow)}</ul>
        </>
      )}

      {unmarked.length > 0 && (
        <details className="la-unmarked">
          <summary>Pa shënuar ({unmarked.length})</summary>
          <ul className="la-list">{unmarked.map(renderRow)}</ul>
        </details>
      )}

      <FlaggedAttemptsPanel sessionId={sessionId} />
    </div>
  );
}

/** The risk points of a scan and why. For the professor only: students never see them. */
function RiskText({ record }) {
  if (record.method !== AttendanceMethod.QR) return null; // marked by hand: there was no scan to judge
  const reasons = record.riskReasons.map((reason) => RiskReasonLabels[reason] ?? reason);
  return (
    <div className={`la-origin la-risk ${record.riskScore > 0 ? 'la-risk-some' : 'muted'}`}>
      {['Rreziku: ' + record.riskScore, ...reasons].join(' · ')}
    </div>
  );
}

/** What the student's phone heard from the laptop, or how many classmates' phones connect it. Nothing heard, or no app: nothing is shown. */
function SignalText({ signal }) {
  const label = ProximityLevelLabels[signal?.level];
  if (!label) return null;
  return (
    <div className="muted la-origin">
      {label} ({signal.level === ProximityLevel.CLASSMATES ? signal.classmates : `${signal.signalDbm} dBm`})
    </div>
  );
}

/** Status + required note for a manual mark or change. */
function RecordEditor({ row, onSave, onCancel }) {
  const current = row.record?.status;
  const choices = MANUAL_STATUSES.filter((s) => s !== current);
  const [status, setStatus] = useState(choices[0]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave(status, note.trim());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form className="la-editor" onSubmit={handleSubmit}>
      <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statusi">
        {choices.map((s) => (
          <option key={s} value={s}>
            {STATUS_TEXT[s]}
          </option>
        ))}
      </select>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Shënim (i detyrueshëm), p.sh. telefoni pa bateri"
        aria-label="Shënim"
        minLength={3}
        maxLength={300}
        required
      />
      <button type="submit" className="btn-ok la-small" disabled={busy || note.trim().length < 3}>
        Ruaj
      </button>
      <button type="button" className="btn-secondary la-small" onClick={onCancel} disabled={busy}>
        Anulo
      </button>
      {error && <p className="alert alert-error la-editor-error">{error}</p>}
    </form>
  );
}
