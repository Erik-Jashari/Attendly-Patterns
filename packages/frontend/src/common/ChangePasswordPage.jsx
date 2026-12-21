import { useState } from 'react';
import { changePassword } from './auth.js';
import NewPasswordFields from './NewPasswordFields.jsx';

/**
 * Change the password. `forced`: the admin created or reset the account, so the user must choose
 * their own password before anything else works.
 */
export default function ChangePasswordPage({ forced = false, onDone }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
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
      await changePassword(current, password);
      setDone(true);
      setCurrent('');
      setPassword('');
      setRepeat('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card login">
      <h2>Ndrysho fjalëkalimin</h2>
      {forced && (
        <p className="alert alert-warn">Llogaria juaj ka një fjalëkalim të përkohshëm. Zgjidhni fjalëkalimin tuaj për të vazhduar.</p>
      )}
      <form onSubmit={handleSubmit}>
        <label className="login-field">
          Fjalëkalimi aktual
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <span className="muted login-hint">Lëreni bosh nëse kyçeni vetëm me Microsoft/Google.</span>
        </label>
        <NewPasswordFields password={password} repeat={repeat} onPassword={setPassword} onRepeat={setRepeat} />
        {done && <p className="alert alert-ok">Fjalëkalimi u ndryshua. Pajisjet e tjera u çkyçën.</p>}
        {error && (
          <p role="alert" className="alert alert-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          Ruaj fjalëkalimin
        </button>
        {!forced && onDone && (
          <button type="button" className="login-link" onClick={onDone}>
            Kthehu
          </button>
        )}
      </form>
    </section>
  );
}
