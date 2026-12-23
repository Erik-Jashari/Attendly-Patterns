import { useCallback, useEffect, useState } from 'react';
import { getHelperStatus, offerHelperPairing } from './attendance-api.js';
import {
  canRunHelper,
  HELPER_FILE,
  helperDownloadName,
  openHelper,
  rememberHelper,
  shouldConnectByItself,
} from './laptop-helper.js';
import './LaptopHelperPanel.css';

/** The laptop asks for a new code every 10 s, so asking more often shows nothing new. */
const STATUS_MS = 10_000;
/** An installed program connects within a few seconds; after that, offer the download. */
const DOWNLOAD_HINT_MS = 6_000;

/**
 * Bluetooth from the professor's laptop, for an open session: opens the helper program, offers it for download
 * when it is not there yet, and shows whether the laptop is sending. Without it everything else still works.
 */
export default function LaptopHelperPanel({ sessionId }) {
  const [broadcasting, setBroadcasting] = useState(null); // null = not known yet
  const [pairing, setPairing] = useState(null); // the code, until the program uses it or it expires
  const [slow, setSlow] = useState(false); // the program did not answer: probably not installed
  const [error, setError] = useState(null);

  const connect = useCallback(async () => {
    setError(null);
    setSlow(false);
    try {
      const { code } = await offerHelperPairing(sessionId);
      setPairing(code);
      openHelper(code);
    } catch (err) {
      setError(err.message);
    }
  }, [sessionId]);

  // More often while waiting for the program, so the panel answers quickly.
  const waiting = pairing !== null;
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const status = await getHelperStatus(sessionId);
        if (cancelled) return;
        setBroadcasting(status.broadcasting);
        if (!status.codeWaiting) setPairing(null); // used, or expired
        if (status.broadcasting) rememberHelper(sessionId);
        else if (!waiting && canRunHelper() && shouldConnectByItself(sessionId)) connect();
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
  }, [sessionId, waiting, connect]);

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setSlow(true), DOWNLOAD_HINT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  return (
    <div className="lh-panel">
      <h3>Bluetooth nga laptopi</h3>
      {error && <p className="alert alert-error">{error}</p>}
      {pairing && !slow && (
        <p role="status">
          Duke u lidhur… Nëse shfletuesi pyet, klikoni <strong>Hap</strong> (Open).
        </p>
      )}
      {pairing && slow && <FirstTime code={pairing} onRetry={connect} />}
      {!pairing && (
        <>
          {broadcasting === true && <p role="status">✓ Laptopi po dërgon sinjal.</p>}
          {broadcasting === false && <p className="muted">Laptopi nuk po dërgon sinjal. Skanimi punon edhe pa të.</p>}
          {canRunHelper() ? (
            <button type="button" className={broadcasting ? 'btn-secondary' : ''} onClick={connect}>
              {broadcasting ? 'Lidh përsëri' : 'Lidh laptopin'}
            </button>
          ) : (
            <p className="muted">Programi ndihmës punon vetëm në Windows.</p>
          )}
        </>
      )}
    </div>
  );
}

/** The program did not open: download it (once per laptop). Its file name carries the code. */
function FirstTime({ code, onRetry }) {
  return (
    <div role="status">
      <p>
        <strong>Hera e parë në këtë laptop?</strong> Duhet një program i vogël, vetëm një herë:
      </p>
      <ol className="lh-steps">
        <li>
          <a className="btn lh-download" href={HELPER_FILE} download={helperDownloadName(code)}>
            Shkarko programin
          </a>
          <div className="muted">Nëse shfletuesi pyet, zgjidhni “Keep”.</div>
        </li>
        <li>Hapni skedarin e shkarkuar (lart djathtas në shfletues).</li>
        <li>
          Nëse Windows paralajmëron, klikoni <strong>More info</strong> dhe pastaj <strong>Run anyway</strong>.
        </li>
      </ol>
      <p className="muted">Lidhet vetë. Herët tjera programi hapet pa këto hapa.</p>
      <button type="button" className="btn-secondary" onClick={onRetry}>
        Provo përsëri
      </button>
      <details>
        <summary className="muted">Me kod</summary>
        <p className="muted">Hapni programin dhe shkruani këtë kod (vlen 5 minuta):</p>
        <p className="lh-code">{code}</p>
      </details>
    </div>
  );
}
