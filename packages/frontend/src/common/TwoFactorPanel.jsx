import { useEffect, useState } from 'react';
import { confirmMfaEnrollment, disableMfa, getMfaStatus, startMfaEnrollment } from './auth.js';
import TotpSetupCode, { TotpCodeField } from './TotpSetupCode.jsx';

/**
 * Two-factor login in the security settings. Professors may turn it on or off; for admins it is
 * required (set up at the first login), so they only see that it is on. Hidden for students.
 */
export default function TwoFactorPanel() {
  const [status, setStatus] = useState(null);
  const [enrollment, setEnrollment] = useState(null);
  const [disabling, setDisabling] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    getMfaStatus()
      .then((data) => active && setStatus(data))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, []);

  async function run(action, done) {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const result = await action();
      done(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      setCode('');
    }
  }

  const start = () => run(startMfaEnrollment, setEnrollment);

  function confirm(event) {
    event.preventDefault();
    run(
      () => confirmMfaEnrollment(code),
      () => {
        setEnrollment(null);
        setStatus((current) => ({ ...current, enabled: true }));
        setMessage('Verifikimi me dy hapa u aktivizua. Kyçja tjetër do të kërkojë kodin.');
      },
    );
  }

  function disable(event) {
    event.preventDefault();
    run(
      () => disableMfa(password, code),
      () => {
        setDisabling(false);
        setPassword('');
        setStatus((current) => ({ ...current, enabled: false }));
        setMessage('Verifikimi me dy hapa u çaktivizua.');
      },
    );
  }

  if (!status?.available) return error ? <p className="alert alert-error">{error}</p> : null;

  return (
    <section className="card login two-factor">
      <h2>Verifikimi me dy hapa</h2>
      <p className="muted">
        Përveç fjalëkalimit, kyçja kërkon një kod nga aplikacioni i autentikimit në telefon. Edhe nëse dikush e
        mëson fjalëkalimin, nuk mund të hyjë pa telefonin tuaj.
      </p>
      <p className={status.enabled ? 'alert alert-ok' : 'alert alert-warn'}>
        {status.enabled ? 'Aktiv' : 'Joaktiv'}
        {status.required && ' · i detyrueshëm për rolin tuaj'}
      </p>

      {!status.enabled && !enrollment && (
        <button type="button" onClick={start} disabled={busy}>
          Aktivizo verifikimin me dy hapa
        </button>
      )}

      {enrollment && (
        <form onSubmit={confirm}>
          <TotpSetupCode {...enrollment} />
          <TotpCodeField value={code} onChange={setCode} />
          <button type="submit" disabled={busy || code.length !== 6}>
            Konfirmo
          </button>
          <button type="button" className="login-link" onClick={() => setEnrollment(null)}>
            Anulo
          </button>
        </form>
      )}

      {status.enabled && !status.required && !disabling && (
        <button type="button" className="btn-secondary" onClick={() => setDisabling(true)}>
          Çaktivizo
        </button>
      )}

      {disabling && (
        <form onSubmit={disable}>
          <label className="login-field">
            Fjalëkalimi
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <TotpCodeField value={code} onChange={setCode} />
          <button type="submit" disabled={busy || code.length !== 6}>
            Çaktivizo verifikimin
          </button>
          <button type="button" className="login-link" onClick={() => setDisabling(false)}>
            Anulo
          </button>
        </form>
      )}

      {status.enabled && status.required && (
        <p className="muted login-hint">Keni humbur telefonin? Administrata mund ta rivendosë verifikimin.</p>
      )}
      {message && <p className="alert alert-ok">{message}</p>}
      {error && (
        <p role="alert" className="alert alert-error">
          {error}
        </p>
      )}
    </section>
  );
}
