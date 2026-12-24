import { SECURITY_LEVELS, SessionEventType, SessionStatus } from '@attendly/shared';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import CheckOutPanel from '../attendance/CheckOutPanel.jsx';
import LaptopHelperPanel from '../attendance/LaptopHelperPanel.jsx';
import LiveAttendanceList from '../attendance/LiveAttendanceList.jsx';
import SpotCheckPanel from '../attendance/SpotCheckPanel.jsx';
import HeadcountPanel from '../reports/HeadcountPanel.jsx';
import { canFloat, openFloatingWindow } from './floating-window.js';
import './ProfessorSessionPage.css';
import { formatCountdown, secondCheckPhase, useNow } from './second-check.js';
import SecondCheckPanel from './SecondCheckPanel.jsx';
import {
  cancelSession,
  closeSession,
  extendSession,
  getMySessions,
  openSession,
} from './sessions-api.js';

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

const NOBODY_MARKED = Object.freeze({ own: 0, guests: 0 });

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

/** "Salla D101 · G1a, G2a"; a session for the whole course has no groups to show. */
function placeText({ room, groups }) {
  return [`Salla ${room?.name ?? '—'}`, groups.map((g) => g.name).join(', ')].filter(Boolean).join(' · ');
}

function StatusBadge({ status }) {
  return <span className={STATUS_BADGE[status]}>{STATUS_TEXT[status]}</span>;
}

/** When scanning closes, or null for the whole class (the rule of ClassSession.scanClosesAt()). */
function scanClosesAt({ security, startTime, openedAt }) {
  if (!security?.scanMinutes) return null;
  const from = Math.max(Date.parse(startTime), Date.parse(openedAt ?? startTime));
  return from + security.scanMinutes * 60_000;
}

function QrImage({ value }) {
  return (
    <div className="ps-qr-code">
      <QRCodeSVG value={value} size={420} marginSize={2} bgColor="#ffffff" fgColor="#000000" title="Kodi QR i seancës" />
    </div>
  );
}

/** The bar that empties until the next code. */
function CodeProgress({ secondsLeft, seconds }) {
  return (
    <div
      className="ps-progress"
      role="progressbar"
      aria-label="Koha deri te kodi i ri"
      aria-valuemin={0}
      aria-valuemax={seconds}
      aria-valuenow={secondsLeft}
    >
      <div className="ps-progress-bar" style={{ width: `${(secondsLeft / seconds) * 100}%` }} />
    </div>
  );
}

/**
 * Shows the current QR code of an OPEN session, for the students in the room to scan.
 * The codes arrive live (Server-Sent Events): the server pushes each new code the moment it is
 * valid. When the session is closed (also automatically at its end time), extended or its second
 * check is started, it calls onChange so the page reloads the list.
 * "Projektor" puts only this panel on the whole screen, with a large live counter.
 * "Dritare lundruese" shows the code in a small window that stays on top of e.g. PowerPoint.
 */
function CurrentQr({ session, marked, busy, onChange, onExtend }) {
  const sessionId = session.id;
  const panelRef = useRef(null);
  const [token, setToken] = useState(null);
  const [error, setError] = useState(null);
  const [floating, setFloating] = useState(null); // the floating window while it is open
  const now = useNow();

  useSessionEvents(sessionId, {
    onEvent: (type, data) => {
      if (type === SessionEventType.TOKEN) {
        setToken(data);
        setError(null);
      } else if (type === SessionEventType.STATE) {
        // Closed (by hand or automatically), extended or second check started: the list must show it.
        const changed =
          Date.parse(data.endTime) !== Date.parse(session.endTime) ||
          (data.secondCheckAt ?? null) !== (session.secondCheckAt ?? null);
        if (data.status !== SessionStatus.OPEN || changed) onChange();
      }
    },
    onError: (message) => setError(message),
  });

  // Closing the session (this panel disappears) closes the floating window too.
  useEffect(() => () => floating?.close(), [floating]);

  /** Shows only the QR panel on the whole screen (for the projector); a second click, or Esc, leaves it. */
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else panelRef.current?.requestFullscreen?.();
  }

  async function toggleFloating() {
    if (floating) return floating.close(); // its 'pagehide' clears the state
    try {
      const opened = await openFloatingWindow();
      opened.addEventListener('pagehide', () => setFloating(null), { once: true });
      setFloating(opened);
    } catch {
      setError('Dritarja lundruese nuk mund të hapet.');
    }
  }

  const seconds = token?.seconds ?? 30;
  const secondsLeft = token
    ? Math.min(seconds, Math.max(0, Math.ceil((Date.parse(token.expiresAt) - now) / 1000)))
    : 0;
  const total = session.enrolledCount;
  const counted = total !== null && total !== undefined;
  const level = SECURITY_LEVELS.find((l) => l.value === session.security?.level);
  const closesAt = scanClosesAt(session);
  const check = secondCheckPhase(session.secondCheckAt, now);
  const checkBanner = check.phase === 'running' && (
    <p className="ps-check-banner" role="status">
      Kontrolli i dytë: skanoni përsëri kodin ({formatCountdown(check.secondsLeft)})
    </p>
  );

  return (
    <section className="card ps-qr" ref={panelRef} aria-label="Kodi QR i seancës së hapur">
      <div className="ps-qr-head">
        <div>
          <div className="ps-qr-course">
            {session.courseCode} · {session.courseName}
          </div>
          <div className="muted">
            {placeText(session)} · {formatTime(session.startTime)} – {formatTime(session.endTime)}
          </div>
          <div className="ps-rules">
            {level && (
              <span className="badge badge-info">
                {level.label}
                {session.security.custom && ' · e ndryshuar'}
              </span>
            )}
            {closesAt !== null && (
              <span className="muted">
                {now <= closesAt ? `Skanimi mbyllet në ${formatTime(closesAt)}` : session.security.checkOut ? 'Skanimi i hyrjes u mbyll. Dalja skanohet ende.' : 'Skanimi u mbyll: shënoni vetë vonesat.'}
              </span>
            )}
          </div>
        </div>
        <div className="ps-qr-buttons">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onExtend}>
            +{EXTEND_MINUTES} min
          </button>
          <button type="button" className="btn-secondary" onClick={toggleFullscreen}>
            Projektor
          </button>
          {canFloat() && session.security?.floatingWindow !== false && (
            <button type="button" className="btn-secondary ps-float-button" onClick={toggleFloating}>
              {floating ? 'Mbyll dritaren' : 'Dritare lundruese'}
            </button>
          )}
        </div>
      </div>

      {error && <p className="alert alert-error">{error}</p>}
      {!token && !error && <p className="muted ps-empty">Duke ngarkuar kodin QR…</p>}
      {checkBanner}

      {token && (
        <>
          <div className="ps-projector">
            <QrImage value={token.value} />
            <div className="ps-counter" aria-live="polite">
              <span className="ps-counter-value">
                {marked.own}
                {counted && <small> / {total}</small>}
              </span>
              <span className="ps-counter-label">të shënuar</span>
              {marked.guests > 0 && <span className="ps-counter-label">+ {marked.guests} nga grupe të tjera</span>}
            </div>
          </div>
          <CodeProgress secondsLeft={secondsLeft} seconds={seconds} />
          <p className="ps-countdown">
            {secondsLeft > 0 ? `Kodi ndërrohet pas ${secondsLeft} s` : 'Duke ndërruar kodin…'}
          </p>
        </>
      )}

      {floating &&
        token &&
        createPortal(
          <div className="ps-float">
            {checkBanner}
            <QrImage value={token.value} />
            <CodeProgress secondsLeft={secondsLeft} seconds={seconds} />
            <p>
              <strong>{session.courseCode}</strong> · {marked.own}
              {counted && ` / ${total}`} të shënuar{marked.guests > 0 && ` + ${marked.guests} të tjerë`}
            </p>
          </div>,
          floating.document.body,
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
          {placeText(session)}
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
        <div className={`ps-review ${flaggedClass(session)}`}>
          {checkRan(session) && <SecondCheckPanel session={session} />}
          {session.security?.headcount && <HeadcountPanel session={session} />}
          {session.security?.spotCheck && <SpotCheckPanel session={session} />}
          {session.security?.checkOut && <CheckOutPanel session={session} />}
          <LiveAttendanceList key={`review-${session.id}`} sessionId={session.id} courseId={session.courseId} />
        </div>
      )}
    </li>
  );
}

/** Courses that only save unusual scans (Relaxed) do not show the list of suspicious attempts. */
const flaggedClass = (session) => (session.security?.unusualScans === 'SAVE' ? 'ps-hide-flagged' : '');

/** A closed session whose second check started before it closed. */
const checkRan = ({ secondCheckAt, closedAt }) =>
  Boolean(secondCheckAt && closedAt && Date.parse(secondCheckAt) <= Date.parse(closedAt));

/** The professor's page: today's sessions with their buttons, and the QR code of the open one. */
export default function ProfessorSessionPage() {
  const [today] = useState(localToday);
  const [sessions, setSessions] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState(null);
  // Marked in the open session: students of its groups, and of other groups.
  const [marked, setMarked] = useState(NOBODY_MARKED);
  const handleCount = useCallback((own, guests) => setMarked({ own, guests }), []);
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
            marked={marked}
            busy={busyId !== null}
            onChange={reload}
            onExtend={() => handleExtend(openOne)}
          />
          <aside className={`card ps-attendees ${flaggedClass(openOne)}`} aria-label="Studentët e shënuar">
            {openOne.security?.secondCheck && (
              <SecondCheckPanel key={`check-${openOne.id}`} session={openOne} onStarted={reload} />
            )}
            {openOne.security?.headcount && <HeadcountPanel key={`count-${openOne.id}`} session={openOne} />}
            {openOne.security?.spotCheck && <SpotCheckPanel key={`names-${openOne.id}`} session={openOne} />}
            {openOne.security?.checkOut && <CheckOutPanel key={`out-${openOne.id}`} session={openOne} />}
            {openOne.security?.bluetoothLaptop && (
              <LaptopHelperPanel key={`helper-${openOne.id}`} sessionId={openOne.id} />
            )}
            <LiveAttendanceList key={`live-${openOne.id}`} sessionId={openOne.id} courseId={openOne.courseId} onCountChange={handleCount} />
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
