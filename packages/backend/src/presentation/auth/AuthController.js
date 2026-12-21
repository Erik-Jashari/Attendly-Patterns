import { z } from 'zod';
import { AuthGuard } from '../../common/auth/auth-guard.js';
import { env } from '../../common/config/env.js';
import { DomainError } from '../../common/errors/domain-errors.js';
import { readCookie } from '../../common/http/cookies.js';

/** httpOnly: JavaScript (and so an XSS attack) cannot read it; sent only to /api/auth. */
const REFRESH_COOKIE = 'attendly_refresh';
/** Binds an external login to the browser that started it (see ExternalLoginService.start). */
const STATE_COOKIE = 'attendly_sso_state';
const COOKIE_PATH = '/api/auth';

const email = z.string({ error: 'Shkruani email-in.' }).trim().min(3, 'Shkruani email-in.').max(254);
const newPassword = z.string({ error: 'Shkruani fjalëkalimin e ri.' }).max(128, 'Fjalëkalimi është shumë i gjatë.');
const totpCode = z
  .string({ error: 'Shkruani kodin me 6 shifra.' })
  .trim()
  .regex(/^\d{6}$/, 'Kodi ka 6 shifra.');

/** The request bodies each action accepts (checked by validateBody in AuthRoutes). */
export const AuthSchemas = Object.freeze({
  login: z.object({
    email,
    password: z.string({ error: 'Shkruani fjalëkalimin.' }).min(1, 'Shkruani fjalëkalimin.').max(128),
  }),
  changePassword: z.object({ currentPassword: z.string().max(128).optional(), newPassword }),
  forgotPassword: z.object({ email }),
  resetPassword: z.object({ token: z.string().min(1).max(200), newPassword }),
  exchange: z.object({ code: z.string().min(1).max(200) }),
  mfaSetup: z.object({ mfaToken: z.string().min(1).max(2000) }),
  mfa: z.object({ mfaToken: z.string().min(1).max(2000), code: totpCode }),
  mfaConfirm: z.object({ code: totpCode }),
  mfaDisable: z.object({ password: z.string({ error: 'Shkruani fjalëkalimin.' }).min(1, 'Shkruani fjalëkalimin.').max(128), code: totpCode }),
});

/** /api/auth: translates HTTP to AuthService / ExternalLoginService / MfaService and sets the session cookie. */
export class AuthController {
  #auth;
  #external;
  #mfa;

  /**
   * @param {import('../../business/auth/AuthService.js').AuthService} auth
   * @param {import('../../business/auth/ExternalLoginService.js').ExternalLoginService} external
   * @param {import('../../business/auth/MfaService.js').MfaService} mfa
   */
  constructor(auth, external, mfa) {
    this.#auth = auth;
    this.#external = external;
    this.#mfa = mfa;
  }

  /** POST /login {email, password} → 200 {token, user} + refresh cookie, or {mfaRequired, setup, mfaToken} (2FA step next) */
  login = async (req, res) => {
    const { email: address, password } = req.body;
    this.#sendSession(res, await this.#auth.login(address, password, req.ip));
  };

  /** POST /refresh (cookie) → 200 {token, user} + new refresh cookie; 204 if there is no cookie (never logged in) */
  refresh = async (req, res) => {
    const refreshToken = readCookie(req, REFRESH_COOKIE);
    if (!refreshToken) {
      res.status(204).end();
      return;
    }
    try {
      this.#sendSession(res, await this.#auth.refresh(refreshToken, req.ip));
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE, this.#cookieOptions());
      throw err;
    }
  };

  /** POST /logout → 204, the refresh token is revoked */
  logout = async (req, res) => {
    await this.#auth.logout(readCookie(req, REFRESH_COOKIE), req.ip);
    res.clearCookie(REFRESH_COOKIE, this.#cookieOptions());
    res.status(204).end();
  };

  /** POST /change-password {currentPassword?, newPassword} → 200 {token, user} (other devices logged out) */
  changePassword = async (req, res) => {
    const { currentPassword, newPassword: password } = req.body;
    const userId = AuthGuard.currentUser(req).id;
    this.#sendSession(res, await this.#auth.changePassword(userId, currentPassword, password, req.ip));
  };

  /** POST /forgot-password {email} → 202, always (does not reveal whether the email exists) */
  forgotPassword = async (req, res) => {
    await this.#auth.requestPasswordReset(req.body.email, req.ip);
    res.status(202).json({ message: 'Nëse email-i ka llogari, do të merrni një link për ndryshimin e fjalëkalimit.' });
  };

  /** POST /reset-password {token, newPassword} → 204 */
  resetPassword = async (req, res) => {
    await this.#auth.resetPassword(req.body.token, req.body.newPassword, req.ip);
    res.status(204).end();
  };

  // ---------- external login (Microsoft / Google) ----------

  /** GET /providers → [{name, label}], only the providers configured in .env */
  providers = (_req, res) => {
    res.json(this.#external.listProviders());
  };

  /** GET /:provider/start → 302 to the provider's login page */
  startExternal = (req, res) => {
    const { url, state } = this.#external.start(req.params.provider, this.#callbackUrl(req.params.provider));
    res.cookie(STATE_COOKIE, state, {
      ...this.#cookieOptions(),
      sameSite: 'lax', // must come back with the provider's redirect, which is a cross-site navigation
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(302, url);
  };

  /**
   * GET /:provider/callback?code&state → 303 to the app with ?login_code=… or ?login_error=…
   * Always a redirect (the browser is navigating, a JSON error would be a dead end).
   */
  externalCallback = async (req, res) => {
    res.clearCookie(STATE_COOKIE, { ...this.#cookieOptions(), sameSite: 'lax' });
    const { code, state, error } = req.query;
    if (error) {
      this.#backToApp(res, { login_error: 'Kyçja u anulua.' });
      return;
    }
    try {
      const loginCode = await this.#external.finish(req.params.provider, {
        code: typeof code === 'string' ? code : null,
        state: typeof state === 'string' ? state : null,
        browserState: readCookie(req, STATE_COOKIE),
        ip: req.ip,
      });
      this.#backToApp(res, { login_code: loginCode });
    } catch (err) {
      if (!(err instanceof DomainError)) console.error(err);
      const message = err instanceof DomainError ? err.message : 'Kyçja dështoi. Provoni përsëri.';
      this.#backToApp(res, { login_error: message });
    }
  };

  /** POST /exchange {code} → 200 {token, user} + refresh cookie, or the 2FA step as after /login */
  exchange = async (req, res) => {
    this.#sendSession(res, await this.#external.redeem(req.body.code, req.ip));
  };

  // ---------- two-factor login (TOTP) ----------

  /** POST /mfa/setup {mfaToken} → {secret, otpauthUrl}: first login of an account that must use 2FA */
  mfaSetup = async (req, res) => {
    res.json(await this.#mfa.beginSetup(req.body.mfaToken));
  };

  /** POST /mfa {mfaToken, code} → 200 {token, user} + refresh cookie */
  mfa = async (req, res) => {
    this.#sendSession(res, await this.#mfa.complete(req.body.mfaToken, req.body.code, req.ip));
  };

  /** GET /mfa → {available, required, enabled} for the logged-in user */
  mfaStatus = async (req, res) => {
    res.json(await this.#mfa.status(AuthGuard.currentUser(req).id));
  };

  /** POST /mfa/enroll → {secret, otpauthUrl}; then /mfa/enroll/confirm {code} → {enabled: true} */
  mfaEnroll = async (req, res) => {
    res.json(await this.#mfa.startEnrollment(AuthGuard.currentUser(req).id));
  };

  mfaConfirm = async (req, res) => {
    res.json(await this.#mfa.confirmEnrollment(AuthGuard.currentUser(req).id, req.body.code, req.ip));
  };

  /** POST /mfa/disable {password, code} → {enabled: false} (only where 2FA is optional) */
  mfaDisable = async (req, res) => {
    const { password, code } = req.body;
    res.json(await this.#mfa.disable(AuthGuard.currentUser(req).id, password, code, req.ip));
  };

  /** A session, or the 2FA challenge (no cookie yet: the session starts only after the code). */
  #sendSession(res, result) {
    if (result.mfaRequired) {
      const { mfaRequired, setup, mfaToken } = result;
      res.json({ mfaRequired, setup, mfaToken });
      return;
    }
    const { accessToken, refreshToken, refreshExpiresAt, user } = result;
    res.cookie(REFRESH_COOKIE, refreshToken, { ...this.#cookieOptions(), expires: refreshExpiresAt });
    res.json({ token: accessToken, user });
  }

  #cookieOptions() {
    return { httpOnly: true, secure: env.secureCookies, sameSite: 'strict', path: COOKIE_PATH };
  }

  /** Must be registered exactly like this at Microsoft/Google (see .env.example). */
  #callbackUrl(provider) {
    return `${env.publicUrl}/api/auth/${encodeURIComponent(provider)}/callback`;
  }

  #backToApp(res, params) {
    res.redirect(303, `${env.publicUrl}/?${new URLSearchParams(params)}`);
  }
}
