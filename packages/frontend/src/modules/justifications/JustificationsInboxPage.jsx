import { JustificationStatus } from '@attendly/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  approveJustification,
  formatDateTime,
  formatDay,
  formatTime,
  getJustifications,
  openDocument,
  rejectJustification,
} from './justifications-api.js';
import './justifications.css';

const VIEWS = [
  { id: 'PENDING', label: 'Në pritje' },
  { id: 'DECIDED', label: 'Të vendosura' },
];

const STATUS = {
  [JustificationStatus.APPROVED]: { text: 'E pranuar', badge: 'badge-ok' },
  [JustificationStatus.REJECTED]: { text: 'E refuzuar', badge: 'badge-danger' },
};

/** The professor's inbox: justifications of the students of their groups, to approve or reject. */
export default function JustificationsInboxPage() {
  const [view, setView] = useState('PENDING');
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  const load = useCallback(async (status) => {
    try {
      setItems(await getJustifications(status));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getJustifications(view)
      .then((list) => !cancelled && setItems(list))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [view]);

  async function decide(action, text) {
    setMessage(null);
    await action();
    setMessage(text);
    await load(view);
  }

  return (
    <section className="jf">
      <h2>Arsyetimet e studentëve</h2>

      <div className="jf-views" role="tablist" aria-label="Arsyetimet">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            className={view === v.id ? '' : 'btn-secondary'}
            onClick={() => {
              if (v.id === view) return;
              setMessage(null);
              setItems(null);
              setView(v.id);
            }}
          >
            {v.label}
          </button>
        ))}
      </div>

      {message && (
        <p role="status" className="alert alert-ok">
          {message}
        </p>
      )}
      {error && <p className="alert alert-error">{error}</p>}
      {items === null && !error && <p className="muted">Duke ngarkuar…</p>}
      {items?.length === 0 && (
        <p className="muted">{view === 'PENDING' ? 'Nuk ka arsyetime në pritje.' : 'Ende nuk keni vendosur për asnjë arsyetim.'}</p>
      )}

      <ul className="jf-list">
        {items?.map((j) => (
          <InboxItem
            key={j.id}
            justification={j}
            onApprove={(comment) =>
              decide(() => approveJustification(j.id, comment), 'Arsyetimi u pranua. Mungesa u shënua e arsyetuar.')
            }
            onReject={(comment) => decide(() => rejectJustification(j.id, comment), 'Arsyetimi u refuzua.')}
          />
        ))}
      </ul>
    </section>
  );
}

function InboxItem({ justification: j, onApprove, onReject }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pending = j.status === JustificationStatus.PENDING;

  async function run(action) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <li className="card jf-card">
      <div className="jf-row">
        <div>
          <div className="jf-title">
            <strong>
              {j.student?.firstName} {j.student?.lastName}
            </strong>
            {j.student?.studentNumber && <span className="muted"> · {j.student.studentNumber}</span>}
            {j.student?.homeGroup && <span className="muted"> · {j.student.homeGroup.name}</span>}
          </div>
          <div className="muted">
            {j.course?.code} · mungesa e {j.session ? `${formatDay(j.session.date)}, ora ${formatTime(j.session.startTime)}` : '—'}
          </div>
        </div>
        {!pending && <span className={`badge ${STATUS[j.status].badge}`}>{STATUS[j.status].text}</span>}
      </div>

      <blockquote className="jf-reason">{j.reason}</blockquote>
      <div className="jf-meta muted">
        Dërguar më {formatDateTime(j.submittedAt)}
        {j.hasDocument && (
          <>
            {' · '}
            <button type="button" className="btn-secondary jf-small" onClick={() => openDocument(j.id).catch((err) => setError(err.message))}>
              Shiko dokumentin
            </button>
          </>
        )}
      </div>

      {!pending && (
        <p className="jf-comment">
          Vendosur më {formatDateTime(j.reviewedAt)}
          {j.reviewer && ` nga ${j.reviewer.firstName} ${j.reviewer.lastName}`}
          {j.reviewComment && (
            <>
              <br />
              <strong>Komenti:</strong> {j.reviewComment}
            </>
          )}
        </p>
      )}

      {pending && (
        <div className="jf-decide">
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Koment (i detyrueshëm për refuzim)"
            aria-label="Koment"
            maxLength={500}
          />
          <button type="button" className="btn-danger" disabled={busy || comment.trim().length < 3} onClick={() => run(() => onReject(comment.trim()))}>
            Refuzo
          </button>
          <button type="button" className="btn-ok" disabled={busy} onClick={() => run(() => onApprove(comment.trim()))}>
            Prano
          </button>
        </div>
      )}
      {error && <p className="alert alert-error">{error}</p>}
    </li>
  );
}
