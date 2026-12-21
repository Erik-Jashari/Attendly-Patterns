import { useEffect, useState } from 'react';
import {
  completeExternalLogin,
  externalLoginUrl,
  getLoginProviders,
  login,
  takeUrlLoginParams,
} from './auth.js';
import ForgotPasswordForm from './ForgotPasswordForm.jsx';
import MfaLoginStep from './MfaLoginStep.jsx';
import ResetPasswordForm from './ResetPasswordForm.jsx';

// Read once when the app loads: the browser may be coming back from Microsoft/Google or a reset email.
const urlParams = takeUrlLoginParams();

/** Login: password, plus a button per enabled external provider; then the 2FA code if it applies; also "forgot password". */
export default function LoginPage() {
  const [mode, setMode] = useState(urlParams.resetToken ? 'reset' : 'login');
  const [notice, setNotice] = useState(null);
  const [providers, setProviders] = useState([]);
  const [challenge, setChallenge] = useState(null);
  const [exchanging, setExchanging] = useState(Boolean(urlParams.code));
  const [externalError, setExternalError] = useState(urlParams.error);

  // Back from Microsoft/Google with a one-time code: exchange it (once). The result is a session (the
  // app opens) or, with 2FA, the code step.
  useEffect(() => {
    const code = urlParams.code;
    if (!code) return;
    urlParams.code = null;
    completeExternalLogin(code)
      .then((result) => {
        if (!result.mfaRequired) return;
        setChallenge(result);
        setMode('mfa');
        setExchanging(false);
      })
      .catch((err) => {
        setExternalError(err.message);
        setExchanging(false);
      });
  }, []);

  useEffect(() => {
    let active = true;
    getLoginProviders().then((list) => active && setProviders(list));
    return () => {
      active = false;
    };
  }, []);

  function backToLogin(message = null) {
    setNotice(message);
    setChallenge(null);
    setMode('login');
  }

  /** The password (or Microsoft/Google) was right; the authenticator code comes next. */
  function askForCode(next) {
    setChallenge(next);
    setMode('mfa');
  }

  return (
    <section className="card login">
      {mode === 'forgot' && <ForgotPasswordForm onBack={backToLogin} />}
      {mode === 'reset' && <ResetPasswordForm token={urlParams.resetToken} onDone={backToLogin} />}
      {mode === 'mfa' && <MfaLoginStep challenge={challenge} onCancel={() => backToLogin()} />}
      {mode === 'login' && (
        <PasswordLogin
          providers={providers}
          notice={notice}
          pending={exchanging}
          externalError={externalError}
          onForgot={() => setMode('forgot')}
          onChallenge={askForCode}
        />
      )}
    </section>
  );
}

function PasswordLogin({ providers, notice, pending, externalError, onForgot, onChallenge }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // undefined until the first submit: until then the Microsoft/Google error (if any) shows.
  const [ownError, setError] = useState(undefined);
  const [submitting, setBusy] = useState(false);
  const error = ownError === undefined ? externalError : ownError;
  const busy = submitting || pending;

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await login(email, password);
      if (result.mfaRequired) onChallenge(result);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Kyçu</h2>
      <p className="muted">Hyni me llogarinë tuaj të UBT-së.</p>

      {providers.length > 0 && (
        <div className="login-providers">
          {providers.map(({ name, label }) => (
            <a key={name} className="btn btn-secondary login-provider" href={externalLoginUrl(name)}>
              Vazhdo me {label}
            </a>
          ))}
          <p className="login-divider">
            <span>ose me fjalëkalim</span>
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <label className="login-field">
          Email
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="login-field">
          Fjalëkalimi
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {notice && !error && <p className="alert alert-ok">{notice}</p>}
        {error && (
          <p role="alert" className="alert alert-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? 'Duke u kyçur…' : 'Kyçu'}
        </button>
        <button type="button" className="login-link" onClick={onForgot}>
          Keni harruar fjalëkalimin?
        </button>
      </form>
    </>
  );
}
