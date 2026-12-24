import { AttendanceMethod, AttendanceStatus, MANUAL_STATUSES, ProximityLevel, ProximityLevelLabels, ReviewStatus, RiskReasonLabels, SessionEventType } from '@attendly/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import { changeRecord, getProximity, getSessionRoster, markStudent } from './attendance-api.js';
import BanControl from './BanControl.jsx';
import FlaggedAttemptsPanel from './FlaggedAttemptsPanel.jsx';
import ReviewPanel from './ReviewPanel.jsx';
import { useBans } from './useBans.js';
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

/** "2027-01-12T00:00:00.000Z" → "12.01.2027" */
const formatDay = (iso) => iso.slice(0, 10).split('-').reverse().join('.');

/** How the record was made, e.g. "09:04" for a scan ("09:04 – 10:28" with an exit scan) or "me dorë: Telefoni pa bateri". */
function origin(record) {
  if (record.coveredWith) {
    const { groups, professor, date } = record.coveredWith;
    return `e ndoqi me ${groups.join(' + ')}, ${professor}, ${formatDay(date)}`;
  }
  if (record.method === AttendanceMethod.MANUAL) return `me dorë${record.note ? `: ${record.note}` : ''}`;
  if (record.method === AttendanceMethod.SYSTEM) return 'pa skanim';
  if (!record.scannedAt) return '';
  return formatTime(record.scannedAt) + (record.leftAt ? ` – ${formatTime(record.leftAt)}` : '');
}

/**
 * The students of a session for its professor: who has been marked (QR scan or by hand), who not yet,
 * and the scan attempts that look like cheating. The professor can mark a student or change a status;
 * both need a note and are recorded in the audit log.
 * A session with groups shows one section per group, and the students of other groups at the end.
 * The list reloads when the server reports a change (live events), not on a timer.
 * `onCountChange(own, guests)` (optional) gets the number of marked students after every reload, those of
 * the session's groups and those of other groups, e.g. for the live counter of the projector view.
 */
export default function LiveAttendanceList({ sessionId, courseId, onCountChange }) {
  const [roster, setRoster] = useState(null);
  const [signals, setSignals] = useState(new Map()); // Bluetooth evidence by studentId
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // studentId of the open editor
  const { bans, reload: reloadBans, error: bansError } = useBans(courseId);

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
  const own = roster?.filter((row) => !row.guest) ?? [];
  const guests = roster?.filter((row) => row.guest) ?? [];
  const ownMarked = own.filter((row) => isMarked(row.record)).length;
  const groups = groupsOf(own);
  const toReview = marked.filter((row) => row.record.reviewStatus === ReviewStatus.PENDING);
  const markedCount = marked.length;

  useEffect(() => {
    if (roster) onCountChange?.(ownMarked, markedCount - ownMarked);
  }, [roster, ownMarked, markedCount, onCountChange]);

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
        {row.guest && <GuestText row={row} />}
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
        {bans && (
          <BanControl
            courseId={courseId}
            studentId={row.student.id}
            name={`${row.student.firstName} ${row.student.lastName}`}
            ban={bans.get(row.student.id)}
            onChanged={reloadBans}
          />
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
        Të shënuar: {ownMarked}
        {roster && <span className="muted"> / {own.length}</span>}
        {markedCount > ownMarked && <span className="muted"> + {markedCount - ownMarked} nga grupe të tjera</span>}
      </h3>
      {(error ?? bansError) && <p className="alert alert-error">{error ?? bansError}</p>}
      {roster && markedCount === 0 && <p className="muted">Ende nuk ka skanuar asnjë student.</p>}
      <ReviewPanel rows={toReview} onReviewed={load} />
      {groups.length === 0 && <StudentRows rows={own} renderRow={renderRow} />}
      {groups.map(({ group, rows }) => (
        <section key={group.id} className="la-group" aria-label={`Grupi ${group.name}`}>
          <h4 className="la-heading">
            <span>
              {group.name}
              {group.direction && <span className="muted"> · {group.direction}</span>}
            </span>
            <span className="la-count">
              {rows.filter((row) => isMarked(row.record)).length} / {rows.length}
            </span>
          </h4>
          <StudentRows rows={rows} renderRow={renderRow} />
        </section>
      ))}
      {guests.length > 0 && (
        <section className="la-group" aria-label="Grupe të tjera">
          <h4 className="la-heading">
            <span>Grupe të tjera</span>
            <span className="la-count">{markedCount - ownMarked}</span>
          </h4>
          <StudentRows rows={guests} renderRow={renderRow} unmarkedText="Studentë të tjerë të lëndës, pa shënuar" />
        </section>
      )}

      <FlaggedAttemptsPanel sessionId={sessionId} />
    </div>
  );
}

/** The groups of these students, by name, each with its rows. Empty for a session of the whole course. */
function groupsOf(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.group) continue;
    if (!groups.has(row.group.id)) groups.set(row.group.id, { group: row.group, rows: [] });
    groups.get(row.group.id).rows.push(row);
  }
  return [...groups.values()].sort((a, b) => a.group.name.localeCompare(b.group.name, 'sq', { numeric: true }));
}

/** Marked students first, then the absences, then (closed) who is not marked yet. */
function StudentRows({ rows, renderRow, unmarkedText = 'Pa shënuar' }) {
  const marked = rows.filter((row) => isMarked(row.record));
  const others = rows.filter((row) => row.record && !isMarked(row.record));
  const unmarked = rows.filter((row) => !row.record);
  return (
    <>
      <ul className="la-list">{marked.map(renderRow)}</ul>
      {others.length > 0 && (
        <>
          <h5 className="la-heading">Mungesa</h5>
          <ul className="la-list">{others.map(renderRow)}</ul>
        </>
      )}
      {unmarked.length > 0 && (
        <details className="la-unmarked">
          <summary>
            {unmarkedText} ({unmarked.length})
          </summary>
          <ul className="la-list">{unmarked.map(renderRow)}</ul>
        </details>
      )}
    </>
  );
}

/** Where a student of another group comes from, and who usually teaches them this course. */
function GuestText({ row: { group, usualProfessor } }) {
  const parts = group ? [group.name, group.direction, group.location] : ['Pa grup'];
  if (usualProfessor) parts.push(`zakonisht me ${usualProfessor}`);
  return <div className="muted la-origin">{parts.filter(Boolean).join(' · ')}</div>;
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
  // Followed with another group: the visit decides about the absence. A guest did not have to be here.
  const canBeAbsent = current !== AttendanceStatus.COVERED && !(row.guest && !row.record);
  const choices = MANUAL_STATUSES.filter((s) => s !== current && (s !== AttendanceStatus.ABSENT || canBeAbsent));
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
