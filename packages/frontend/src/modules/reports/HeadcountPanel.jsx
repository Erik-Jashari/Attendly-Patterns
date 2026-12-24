import { HeadcountResult, MAX_HEADCOUNT, SessionEventType, SessionStatus, compareHeadcount } from '@attendly/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionEvents } from '../../common/realtime/useSessionEvents.js';
import { getHeadcount, saveHeadcount } from './reports-api.js';
import './reports.css';

/** Many scans close together cause one reload. */
const RELOAD_DELAY_MS = 250;

/** What the comparison means for the professor, and how it looks. */
const RESULTS = {
  [HeadcountResult.MATCH]: { className: 'alert-ok', text: () => 'Numrat përputhen.' },
  [HeadcountResult.TOO_MANY_MARKED]: {
    className: 'alert-error',
    text: (n) => `${n} të shënuar më shumë se njerëz në sallë. Dikush mund të jetë shënuar pa qenë këtu: thirrni disa emra.`,
  },
  [HeadcountResult.NOT_ALL_MARKED]: {
    className: 'alert-warn',
    text: (n) => `${n} në sallë ende pa u shënuar.`,
  },
};

/**
 * "41 marked, how many people do you see?" The professor enters a number, and Attendly compares it with
 * the marked students. Shown only when the session's rules have the headcount on.
 * On a closed session it shows the last count, without the form.
 */
export default function HeadcountPanel({ session }) {
  const sessionId = session.id;
  const open = session.status === SessionStatus.OPEN;
  const [data, setData] = useState(null); // { marked, count }
  const [people, setPeople] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await getHeadcount(sessionId));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [sessionId]);

  const reloadTimer = useRef(null);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);
  useSessionEvents(sessionId, {
    onConnected: load,
    onEvent: (type) => {
      if (type !== SessionEventType.ATTENDANCE) return;
      clearTimeout(reloadTimer.current);
      reloadTimer.current = setTimeout(load, RELOAD_DELAY_MS);
    },
  });

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setData(await saveHeadcount(sessionId, Number(people)));
      setPeople('');
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  const count = data?.count;
  const comparison = count && compareHeadcount(count);
  const result = comparison && RESULTS[comparison.result];

  return (
    <div className="rp-headcount">
      <h3>Numërimi i të pranishmëve</h3>
      {error && <p className="alert alert-error">{error}</p>}
      {open && data && (
        <form className="rp-headcount-form" onSubmit={handleSubmit}>
          <label htmlFor={`headcount-${sessionId}`}>{data.marked} të shënuar. Sa studentë shihni në sallë?</label>
          <input
            id={`headcount-${sessionId}`}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_HEADCOUNT}
            step={1}
            value={people}
            onChange={(e) => setPeople(e.target.value)}
            required
          />
          <button type="submit" className="btn-secondary" disabled={busy || people === ''}>
            Krahaso
          </button>
        </form>
      )}
      {!open && data && !count && <p className="muted">Nuk u numërua gjatë kësaj seance.</p>}
      {count && (
        <>
          <p className={`alert ${result.className}`} role="status">
            {count.people} në sallë, {count.marked} të shënuar. {result.text(comparison.difference)}
          </p>
          {open && count.marked !== data.marked && (
            <p className="muted">Pas numërimit ndryshoi numri i të shënuarve (tani {data.marked}). Numëroni përsëri.</p>
          )}
        </>
      )}
    </div>
  );
}
