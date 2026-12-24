import { BAN_REASON_MAX, BAN_REASON_MIN } from '@attendly/shared';
import { useEffect, useRef, useState } from 'react';
import { banStudent, liftBan } from './attendance-api.js';
import './BanControl.css';

/**
 * Bans a student from the professor's sessions of a course, or lifts the ban. Both ask first.
 * @param {{courseId: string, studentId: string, name: string, ban: object | undefined, onChanged: () => unknown}} props
 */
export default function BanControl({ courseId, studentId, name, ban, onChanged }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);

  async function lift() {
    if (!window.confirm(`Të hiqet përjashtimi i ${name}? Studenti do të mund të skanojë përsëri dhe do të njoftohet.`)) return;
    setError(null);
    try {
      await liftBan(ban);
      await onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <span className="ban-control">
      {ban ? (
        <>
          <span className="badge badge-danger" title={`Arsyeja: ${ban.reason}`}>
            I përjashtuar
          </span>
          <button type="button" className="btn-secondary ban-small" onClick={lift}>
            Hiq përjashtimin
          </button>
        </>
      ) : (
        <button type="button" className="btn-secondary ban-small" onClick={() => setAsking(true)}>
          Përjashto
        </button>
      )}
      {error && <span className="ban-error">{error}</span>}
      {asking && (
        <BanDialog
          name={name}
          onClose={() => setAsking(false)}
          onConfirm={async (reason) => {
            await banStudent(courseId, studentId, reason);
            setAsking(false);
            await onChanged();
          }}
        />
      )}
    </span>
  );
}

function BanDialog({ name, onConfirm, onClose }) {
  const dialogRef = useRef(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="ban-dialog" onClose={onClose} aria-label={`Përjashto ${name}`}>
      <form onSubmit={handleSubmit}>
        <h3>Të përjashtohet {name}?</h3>
        <p>
          Studenti nuk do të mund të skanojë në seancat <strong>tuaja</strong> të kësaj lënde derisa ta hiqni përjashtimin.
          Lëndën mund ta ndjekë me një profesor tjetër.
        </p>
        <label>
          Arsyeja
          <textarea
            rows={3}
            required
            minLength={BAN_REASON_MIN}
            maxLength={BAN_REASON_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <p className="alert alert-warn">Studenti do ta shohë këtë arsye.</p>
        {error && <p className="alert alert-error">{error}</p>}
        <div className="ban-dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Anulo
          </button>
          <button type="submit" className="btn-danger" disabled={busy || reason.trim().length < BAN_REASON_MIN}>
            Përjashto
          </button>
        </div>
      </form>
    </dialog>
  );
}
