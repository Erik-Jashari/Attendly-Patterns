import { useState } from 'react';
import { resetPassword } from './auth.js';
import NewPasswordFields from './NewPasswordFields.jsx';

/** Opened from the link in the reset email (?reset_token=…). */
export default function ResetPasswordForm({ token, onDone }) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (password !== repeat) {
      setError('Fjalëkalimet nuk përputhen.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await resetPassword(token, password);
      onDone('Fjalëkalimi u ndryshua. Kyçuni me fjalëkalimin e ri.');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Fjalëkalim i ri</h2>
      <form onSubmit={handleSubmit}>
        <NewPasswordFields password={password} repeat={repeat} onPassword={setPassword} onRepeat={setRepeat} />
        {error && (
          <p role="alert" className="alert alert-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          Ruaj fjalëkalimin
        </button>
        <button type="button" className="login-link" onClick={() => onDone()}>
          Kthehu te kyçja
        </button>
      </form>
    </>
  );
}
