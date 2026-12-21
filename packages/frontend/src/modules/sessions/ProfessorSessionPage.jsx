import { SessionEventType, SessionStatus } from '@attendly/shared';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import LiveAttendanceList from '../attendance/LiveAttendanceList.jsx';
import './ProfessorSessionPage.css';
import {
  cancelSession,
  closeSession,
  extendSession,
  getMySessions,
  openSession,
} from './sessions-api.js';

/** Lifetime of a code (QrTokenFactory.LIFETIME_SECONDS on the server); only used to draw the progress bar. */
const QR_LIFETIME_S = 30;

/** How much one click on "+15 min" extends a session. */
const EXTEND_MINUTES = 15;

const STATUS_TEXT = {
  [SessionStatus.SCHEDULED]: 'E planifikuar',
  [SessionStatus.OPEN]: 'E hapur',
  [SessionStatus.CLOSED]: 'E mbyllur',
  [SessionStatus.CANCELLED]: 'E anuluar',
};

/** Card modifier (ProfessorSessionPage.css) and shared badge colour (index.css) for each status. */
const STATUS_CLASS = {
  [SessionStatus.SCHEDULED]: 'scheduled',
  [SessionStatus.OPEN]: 'open',
  [SessionStatus.CLOSED]: 'closed',
  [SessionStatus.CANCELLED]: 'cancelled',
};
const STATUS_BADGE = {
  [SessionStatus.SCHEDULED]: 'badge badge-info',
  [SessionStatus.OPEN]: 'badge badge-ok',
  [SessionStatus.CLOSED]: 'badge',
  [SessionStatus.CANCELLED]: 'badge badge-danger',
};

/** Today's date as YYYY-MM-DD in local time (toISOString would use UTC and can give yesterday). */
function localToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const formatTime = (iso) =>
  new Date(iso).toLocaleTimeString('sq-AL', { hour: '2-digit', minute: '2-digit', hour12: false });

// Written out by hand: many browsers have no Albanian names for days and months and fall back to English.
const DAYS = ['e diel', 'e hënë', 'e martë', 'e mërkurë', 'e enjte', 'e premte', 'e shtunë'];
const MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];

/** E.g. "e diel, 13 dhjetor 2026". */
function formatToday() {
  const d = new Date();
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function StatusBadge({ status }) {
  return <span className={STATUS_BADGE[status]}>{STATUS_TEXT[status]}</span>;
}

/**
 * Shows the current QR code of an OPEN session, for the students in the room to scan.
 * The codes arrive live (Server-Sent Events): the server pushes each new code the moment it is
 * valid. When the session is closed (also automatically at its end time) or extended, it calls
 * onChange so the page reloads the list.
 * "Projektor" puts only this panel on the whole screen, with a large live counter.
 */
function CurrentQr({ session, markedCount, busy, onChange, onExtend }) {
  const sessionId = session.id;
  const panelRef = useRef(null);
  const [token, setToken] = useState(null);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  useSessionEvents(sessionId, {
    onEvent: (type, data) => {
      if (type === SessionEventType.TOKEN) {
        setToken(data);
        setError(null);
      } else if (type === SessionEventType.STATE) {
        // Closed (by hand or automatically) or extended: the list must show it.
        const extended = Date.parse(data.endTime) !== Date.parse(session.endTime);
        if (data.status !== SessionStatus.OPEN || extended) onChange();
      }
    },
    onError: (message) => setError(message),
  });

  // Ticks once a second, only for the countdown text.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  /** Shows only the QR panel on the whole screen (for the projector); a second click, or Esc, leaves it. */
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else panelRef.current?.requestFullscreen?.();
  }

  const secondsLeft = token
    ? Math.min(QR_LIFETIME_S, Math.max(0, Math.ceil((Date.parse(token.expiresAt) - now) / 1000)))
    : 0;
  const percentLeft = Math.min(100, (secondsLeft / QR_LIFETIME_S) * 100);
  const total = session.enrolledCount;

  return (
    <section className="card ps-qr" ref={panelRef} aria-label="Kodi QR i seancës së hapur">
      <div className="ps-qr-head">
        <div>
          <div className="ps-qr-course">
            {session.courseCode} · {session.courseName}
          </div>
          <div className="muted">
            Salla {session.room?.name ?? '—'} · {formatTime(session.startTime)} – {formatTime(session.endTime)}
          </div>
        </div>
        <div className="ps-qr-buttons">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onExtend}>
            +{EXTEND_MINUTES} min
          </button>
          <button type="button" className="btn-secondary" onClick={toggleFullscreen}>
            Projektor
          </button>
        </div>
      </div>

      {error && <p className="alert alert-error">{error}</p>}
      {!token && !error && <p className="muted ps-empty">Duke ngarkuar kodin QR…</p>}

      {token && (
        <>
          <div className="ps-projector">
            <div className="ps-qr-code">
              <QRCodeSVG
                value={token.value}
                size={420}
                marginSize={2}
                bgColor="#ffffff"
                fgColor="#000000"
                title="Kodi QR i seancës"
              />
            </div>
            <div className="ps-counter" aria-live="polite">
              <span className="ps-counter-value">
                {markedCount ?? 0}
                {total !== null && total !== undefined && <small> / {total}</small>}
              </span>
              <span className="ps-counter-label">të shënuar</span>
            </div>
          </div>
          <div
            className="ps-progress"
            role="progressbar"
            aria-label="Koha deri te kodi i ri"
            aria-valuemin={0}
            aria-valuemax={QR_LIFETIME_S}
            aria-valuenow={secondsLeft}
          >
            <div className="ps-progress-bar" style={{ width: `${percentLeft}%` }} />
          </div>
          <p className="ps-countdown">
            {secondsLeft > 0 ? `Kodi ndërrohet pas ${secondsLeft} s` : 'Duke ndërruar kodin…'}
          </p>
          <p className="muted ps-manual">
            Kodi për futje me dorë: <code>{token.value}</code>
          </p>
        </>
      )}
    </section>
  );
}

/** One session of the day: time, course, room, status and its buttons (open, close, extend, cancel). */
function SessionCard({ session, busy, reviewing, onOpen, onClose, onExtend, onCancel, onReview }) {
  const { status } = session;
  const canExtend = status === SessionStatus.SCHEDULED || status === SessionStatus.OPEN;
  return (
    <li className={`card ps-card ps-card-${STATUS_CLASS[status]}`}>
      <div className="ps-time">
        {formatTime(session.startTime)}
        <small>deri {formatTime(session.endTime)}</small>
      </div>
      <div>
        <div className="ps-course">
          <strong>{session.courseCode}</strong>
          {session.courseName}
        </div>
        <div className="muted ps-room">
          Salla {session.room?.name ?? '—'}
          {session.enrolledCount !== null && ` · ${session.enrolledCount} studentë`}
        </div>
        {status === SessionStatus.CANCELLED && session.cancelReason && (
          <div className="ps-reason">Arsyeja: {session.cancelReason}</div>
        )}
      </div>
      <div className="ps-actions">
        <StatusBadge status={status} />
        {canExtend && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={onExtend}>
            +{EXTEND_MINUTES} min
          </button>
        )}
        {status === SessionStatus.SCHEDULED && (
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>
              Anulo
            </button>
            <button type="button" className="btn-ok" disabled={busy} onClick={onOpen}>
              Hap seancën
            </button>
          </>
        )}
        {status === SessionStatus.OPEN && (
          <button type="button" className="btn-danger" disabled={busy} onClick={onClose}>
            Mbyll seancën
          </button>
        )}
        {status === SessionStatus.CLOSED && (
          <button type="button" className="btn-secondary" onClick={onReview} aria-expanded={reviewing}>
            {reviewing ? 'Fshih prezencën' : 'Prezenca'}
          </button>
        )}
      </div>
      {reviewing && (
        <div className="ps-review">
          <LiveAttendanceList key={`review-${session.id}`} sessionId={session.id} />
        </div>
      )}
    </li>
  );
}

/** The professor's page: today's sessions with their buttons, and the QR code of the open one. */
export default function ProfessorSessionPage() {
  const [today] = useState(localToday);
  const [sessions, setSessions] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState(null);
  const [markedCount, setMarkedCount] = useState(null);
  const [reviewId, setReviewId] = useState(null); // closed session whose attendance is shown

  useEffect(() => {
    let cancelled = false;
    getMySessions(today)
      .then((list) => !cancelled && setSessions(list))
      .catch((err) => !cancelled && setMessage({ ok: false, text: err.message }));
    return () => {
      cancelled = true;
    };
  }, [today]);

  /** Reloads the list from the server (the source of truth for each session's status). */
  const reload = useCallback(async () => {
    try {
      setSessions(await getMySessions(today));
    } catch (err) {
      setMessage({ ok: false, text: err.message });
    }
  }, [today]);

  /** Runs a request on one session, then reloads the list. */
  async function run(sessionId, action, successText) {
    setBusyId(sessionId);
    setMessage(null);
    try {
      await action(sessionId);
      setMessage({ ok: true, text: successText });
    } catch (err) {
      setMessage({ ok: false, text: err.message });
    }
    await reload();
    setBusyId(null);
  }

  const openOne = sessions?.find((s) => s.status === SessionStatus.OPEN);

  function handleClose(session) {
    const confirmed = window.confirm(
      'Ta mbyllni seancën? Studentët që nuk kanë skanuar do të shënohen mungues.',
    );
    if (confirmed) run(session.id, closeSession, 'Seanca u mbyll.');
  }

  function handleCancel(session) {
    const reason = window.prompt(
      `Anulimi i seancës ${session.courseCode} në ${formatTime(session.startTime)}.\nShkruani arsyen (studentët do ta shohin):`,
    );
    if (reason === null) return;
    run(session.id, (id) => cancelSession(id, reason), 'Seanca u anulua. Nuk do të shënohen mungesa.');
  }

  function handleExtend(session) {
    run(session.id, (id) => extendSession(id, EXTEND_MINUTES), `Seanca u zgjat me ${EXTEND_MINUTES} minuta.`);
  }

  return (
    <section>
      <header className="ps-header">
        <h2>Seancat e mia sot</h2>
        <span className="muted">{formatToday()}</span>
      </header>

      {message && (
        <p role="status" className={`alert ${message.ok === false ? 'alert-error' : 'alert-ok'}`}>
          {message.text}
        </p>
      )}

      {openOne && (
        <div className="ps-live">
          <CurrentQr
            key={openOne.id}
            session={openOne}
            markedCount={markedCount}
            busy={busyId !== null}
            onChange={reload}
            onExtend={() => handleExtend(openOne)}
          />
          <aside className="card ps-attendees" aria-label="Studentët e shënuar">
            <LiveAttendanceList key={`live-${openOne.id}`} sessionId={openOne.id} onCountChange={setMarkedCount} />
          </aside>
        </div>
      )}

      {sessions === null && !message && <p className="muted ps-empty">Duke ngarkuar…</p>}
      {sessions?.length === 0 && <p className="muted ps-empty">Nuk keni seanca sot.</p>}

      {sessions?.length > 0 && openOne && <h3 className="ps-section-title">Të gjitha seancat e sotme</h3>}
      {sessions?.length > 0 && (
        <ul className="ps-list">
          {sessions.map((session) => (
            <SessionCard
              key={session.id}
              session={session}
              busy={busyId !== null}
              reviewing={reviewId === session.id}
              onReview={() => setReviewId((id) => (id === session.id ? null : session.id))}
              onOpen={() => run(session.id, openSession, 'Seanca u hap.')}
              onClose={() => handleClose(session)}
              onExtend={() => handleExtend(session)}
              onCancel={() => handleCancel(session)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
