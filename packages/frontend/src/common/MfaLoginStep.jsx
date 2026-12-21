import { useEffect, useState } from 'react';
import { beginMfaSetup, completeMfa } from './auth.js';
import TotpSetupCode, { TotpCodeField } from './TotpSetupCode.jsx';

/**
 * The second login step (after the password or Microsoft/Google): the code from the authenticator app.
 * challenge.setup: the account must use 2FA but has no app yet, so the QR code to scan comes first.
 * A correct code starts the session (App then shows the user's pages).
 */
export default function MfaLoginStep({ challenge, onCancel }) {
  const [setupCode, setSetupCode] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!challenge.setup) return;
    let active = true;
    beginMfaSetup(challenge.mfaToken)
      .then((data) => active && setSetupCode(data))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [challenge]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await completeMfa(challenge.mfaToken, code);
    } catch (err) {
      setError(err.message);
      setCode('');
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Verifikimi me dy hapa</h2>
      <p className="muted">
        {challenge.setup
          ? 'Llogaria juaj kërkon një aplikacion autentikimi. Konfigurojeni tani; duhet vetëm një herë.'
          : 'Shkruani kodin me 6 shifra nga aplikacioni i autentikimit.'}
      </p>
      {setupCode && <TotpSetupCode {...setupCode} />}
      <form onSubmit={handleSubmit}>
        <TotpCodeField value={code} onChange={setCode} autoFocus={!challenge.setup} />
        {error && (
          <p role="alert" className="alert alert-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || code.length !== 6 || (challenge.setup && !setupCode)}>
          {busy ? 'Duke verifikuar…' : 'Verifiko'}
        </button>
        <button type="button" className="login-link" onClick={onCancel}>
          Kthehu te kyçja
        </button>
      </form>
    </>
  );
}
