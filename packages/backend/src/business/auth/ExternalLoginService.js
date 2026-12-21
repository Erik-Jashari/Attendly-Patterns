import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../../common/errors/domain-errors.js';
import { AuditAction } from '../audit/AuditAction.js';
import { PendingLoginStore } from './PendingLoginStore.js';
import { pkceChallenge, randomToken } from './secure-random.js';

const EXPIRED = 'Kyçja skadoi ose u hap në një shfletues tjetër. Provoni përsëri.';

/**
 * "Sign in with Microsoft / Google". The providers are optional: app.js passes only the ones
 * configured in .env, so an empty list simply means password login only.
 *
 * The rule: an external login proves WHO the user is, it never creates an account. The admin
 * creates/imports the accounts; the first external login links the provider account to the
 * existing user by a verified email, and later logins find the user by the provider's permanent id.
 */
export class ExternalLoginService {
  static FLOW_TTL_MS = 10 * 60 * 1000;
  static LOGIN_CODE_TTL_MS = 60 * 1000;

  #auth;
  #users;
  #audit;
  #providers;
  #flows;
  #codes;
  #now;

  /**
   * @param {object} deps
   * @param {import('./AuthService.js').AuthService} deps.auth
   * @param {import('../../data/auth/UserRepository.js').UserRepository} deps.users
   * @param {import('../audit/AuditService.js').AuditService} deps.audit
   * @param {import('../../data/auth/IdentityProvider.js').IdentityProvider[]} deps.providers
   * @param {() => Date} [deps.now]
   */
  constructor({ auth, users, audit, providers = [], now = () => new Date() }) {
    this.#auth = auth;
    this.#users = users;
    this.#audit = audit;
    this.#providers = new Map(providers.map((provider) => [provider.name, provider]));
    this.#flows = new PendingLoginStore(ExternalLoginService.FLOW_TTL_MS, now);
    this.#codes = new PendingLoginStore(ExternalLoginService.LOGIN_CODE_TTL_MS, now);
    this.#now = now;
  }

  /** @returns {{name: string, label: string}[]} the buttons the login page shows */
  listProviders() {
    return [...this.#providers.values()].map(({ name, label }) => ({ name, label }));
  }

  /**
   * Step 1: where to send the browser. `state` must also be stored in the browser (cookie), so the
   * answer can only be finished by the browser that started it (stops login CSRF: otherwise someone
   * could log a classmate's phone into the attacker's account and collect their scans).
   * @returns {{url: string, state: string}}
   */
  start(providerName, redirectUri) {
    const provider = this.#provider(providerName);
    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    this.#flows.put(state, { provider: provider.name, nonce, codeVerifier, redirectUri });
    const url = provider.authorizationUrl({ redirectUri, state, nonce, codeChallenge: pkceChallenge(codeVerifier) });
    return { url, state };
  }

  /**
   * Step 2: the provider sent the browser back with a code.
   * @returns {Promise<string>} a one-time login code (60 s) that the frontend exchanges for tokens,
   *   so no token ever appears in a URL
   */
  async finish(providerName, { code, state, browserState, ip = null }) {
    const provider = this.#provider(providerName);
    if (!state || state !== browserState) throw new UnauthenticatedError(EXPIRED);
    const flow = this.#flows.take(state);
    if (!flow || flow.provider !== provider.name || !code) throw new UnauthenticatedError(EXPIRED);

    const identity = await provider.identify({
      code,
      redirectUri: flow.redirectUri,
      codeVerifier: flow.codeVerifier,
      nonce: flow.nonce,
    });
    const user = await this.#resolveUser(provider, identity, ip);

    const loginCode = randomToken();
    this.#codes.put(loginCode, { userId: user.id, method: provider.name });
    return loginCode;
  }

  /** Step 3: the one-time code becomes a normal session (same tokens as a password login). */
  async redeem(loginCode, ip = null) {
    const entry = loginCode ? this.#codes.take(loginCode) : null;
    if (!entry) throw new UnauthenticatedError(EXPIRED);
    const user = await this.#users.findById(entry.userId);
    if (!user) throw new UnauthenticatedError(EXPIRED);
    return this.#auth.finishLogin(user, ip, entry.method); // may ask for the 2FA code first
  }

  /** The Attendly user for an external account, following the linking rules. */
  async #resolveUser(provider, identity, ip) {
    const reject = async (reason, error) => {
      await this.#audit.record({
        action: AuditAction.EXTERNAL_LOGIN_REJECTED,
        details: { provider: provider.name, reason, email: identity.email, organization: identity.organization },
        ip,
      });
      throw error;
    };

    const allowed = provider.allowedOrganizations;
    const fromAllowedOrganization = allowed.includes(identity.organization);
    if (allowed.length > 0 && !fromAllowedOrganization) {
      await reject(
        'organization',
        new ForbiddenError(`Kjo llogari ${provider.label} nuk lejohet. Përdorni llogarinë e universitetit.`),
      );
    }

    const rejectInactive = () =>
      reject('inactive', new ForbiddenError('Llogaria juaj është çaktivizuar. Kontaktoni administratën.'));

    let user = await this.#users.findByIdentity(provider.identityType, identity.subject);
    if (user) {
      if (!user.isActive) await rejectInactive();
      await this.#users.touchIdentity(provider.identityType, identity.subject, this.#now());
    } else {
      // First login with this provider account: link it by email, but only by an email the provider
      // (or an organization we trust) guarantees.
      if (!identity.email || !(identity.emailVerified || fromAllowedOrganization)) {
        await reject(
          'unverified_email',
          new ForbiddenError(`Email-i i kësaj llogarie ${provider.label} nuk është i verifikuar. Kyçuni me fjalëkalim.`),
        );
      }
      user = await this.#users.findByEmail(identity.email);
      if (!user) {
        await reject(
          'no_account',
          new NotFoundError(`Nuk ka llogari Attendly për ${identity.email}. Kontaktoni administratën.`),
        );
      }
      if (!user.isActive) await rejectInactive(); // before linking: a deactivated account gets no new login method
      if (await this.#users.findIdentity(user.id, provider.identityType)) {
        await reject(
          'already_linked',
          new ForbiddenError(`Kjo llogari Attendly është lidhur tashmë me një llogari tjetër ${provider.label}.`),
        );
      }
      await this.#users.linkIdentity({
        userId: user.id,
        provider: provider.identityType,
        subject: identity.subject,
        email: identity.email,
        at: this.#now(),
      });
      await this.#audit.record({
        action: AuditAction.IDENTITY_LINKED,
        actorId: user.id,
        entityType: 'User',
        entityId: user.id,
        details: { provider: provider.name, email: identity.email },
        ip,
      });
    }
    return user;
  }

  #provider(name) {
    const provider = this.#providers.get(name);
    if (!provider) throw new NotFoundError('Kjo mënyrë kyçjeje nuk është e aktivizuar.');
    return provider;
  }
}
