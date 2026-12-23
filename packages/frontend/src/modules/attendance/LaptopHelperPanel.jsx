import { useEffect, useState } from 'react';
import { getHelperStatus, offerHelperPairing } from './attendance-api.js';
import './LaptopHelperPanel.css';

/** The laptop asks for a new code every 10 s, so asking more often shows nothing new. */
const STATUS_MS = 10_000;

/**
 * Bluetooth from the professor's laptop, for an open session: gives the pairing code for the helper
 * program and shows whether the laptop is sending. Without the program everything else still works.
 */
export default function LaptopHelperPanel({ sessionId }) {
  const [broadcasting, setBroadcasting] = useState(null); // null = not known yet
  const [pairing, setPairing] = useState(null); // the code, while it can be typed in
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // More often while the professor is typing the code, so the panel answers quickly.
  const waiting = pairing !== null;
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const status = await getHelperStatus(sessionId);
        if (cancelled) return;
        setBroadcasting(status.broadcasting);
        if (!status.codeWaiting) setPairing(null); // typed in, or expired
      } catch {
        // Keeps the last known state; the next check tries again.
      }
    };
    check();
    const timer = setInterval(check, waiting ? 2_000 : STATUS_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessionId, waiting]);

  async function offer() {
    setBusy(true);
    setError(null);
    try {
      setPairing((await offerHelperPairing(sessionId)).code);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  return (
    <div className="lh-panel">
      <h3>Bluetooth nga laptopi</h3>
      {error && <p className="alert alert-error">{error}</p>}
      {pairing ? (
        <>
          <p className="muted">Shkruajeni këtë kod te programi ndihmës në laptopin tuaj. Vlen 5 minuta.</p>
          <p className="lh-code">{pairing}</p>
        </>
      ) : (
        <>
          {broadcasting === true && <p role="status">Laptopi po dërgon sinjal.</p>}
          {broadcasting === false && <p className="muted">Programi ndihmës nuk po dërgon. Skanimi punon edhe pa të.</p>}
          <button type="button" className="btn-secondary" disabled={busy} onClick={offer}>
            {broadcasting ? 'Lidh përsëri' : 'Lidh laptopin'}
          </button>
        </>
      )}
    </div>
  );
}
