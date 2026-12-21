import { useState } from 'react';
import { requestPasswordReset } from './auth.js';

/** Asks for a reset link by email. The answer never says whether the email has an account. */
export default function ForgotPasswordForm({ onBack }) {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setMessage(await requestPasswordReset(email));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Keni harruar fjalëkalimin?</h2>
      <p className="muted">Shkruani email-in dhe do t’ju dërgojmë një link për fjalëkalim të ri.</p>
      <form onSubmit={handleSubmit}>
        <label className="login-field">
          Email
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {message && <p className="alert alert-ok">{message}</p>}
        {error && (
          <p role="alert" className="alert alert-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || Boolean(message)}>
          Dërgo linkun
        </button>
        <button type="button" className="login-link" onClick={() => onBack()}>
          Kthehu te kyçja
        </button>
      </form>
    </>
  );
}
