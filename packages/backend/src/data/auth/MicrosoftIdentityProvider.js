import { UnauthenticatedError } from '../../common/errors/domain-errors.js';
import { IdentityProvider } from './IdentityProvider.js';

/** The tenant id Microsoft uses for personal accounts (Outlook, Hotmail, Live). */
const PERSONAL_ACCOUNTS_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

/** The tenant values that mean "several tenants", not one specific organization. */
const MULTI_TENANT = new Set(['common', 'organizations', 'consumers']);

/** "Sign in with Microsoft" (Microsoft Entra ID, e.g. the university's Microsoft 365 accounts). */
export class MicrosoftIdentityProvider extends IdentityProvider {
  #tenant;

  /**
   * @param {{clientId: string, clientSecret: string, tenant: string, allowedTenants: string[]}} config
   * @param {typeof fetch} [fetchImpl]
   */
  constructor({ clientId, clientSecret, tenant, allowedTenants }, fetchImpl) {
    const base = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}`;
    super({
      name: 'microsoft',
      label: 'Microsoft',
      identityType: 'MICROSOFT',
      allowedOrganizations: allowedTenants,
      clientId,
      clientSecret,
      authorizeEndpoint: `${base}/oauth2/v2.0/authorize`,
      tokenEndpoint: `${base}/oauth2/v2.0/token`,
      jwksUri: `${base}/discovery/v2.0/keys`,
      fetchImpl,
    });
    this.#tenant = tenant;
  }

  /** Microsoft's issuer contains the account's own tenant, so it is checked against `tid`. */
  checkIssuer(claims) {
    const { tid, iss } = claims;
    const fromThisTenant = MULTI_TENANT.has(this.#tenant) || tid === this.#tenant;
    if (typeof tid !== 'string' || iss !== `https://login.microsoftonline.com/${tid}/v2.0` || !fromThisTenant) {
      throw new UnauthenticatedError('Microsoft nuk e konfirmoi kyçjen. Provoni përsëri.');
    }
  }

  /**
   * The account is identified by tenant + object id, never by email: an organization's admin can
   * put any email on an account, so an email from an unknown tenant proves nothing
   * (the "nOAuth" account takeover). Only personal accounts' emails count as verified here;
   * the business layer also trusts the emails of allowed tenants (e.g. UBT).
   */
  toIdentity(claims) {
    const email = claims.email ?? claims.preferred_username;
    return {
      provider: this.identityType,
      subject: `${claims.tid}:${claims.oid ?? claims.sub}`,
      email: typeof email === 'string' ? email.trim().toLowerCase() : null,
      emailVerified: claims.tid === PERSONAL_ACCOUNTS_TENANT,
      organization: claims.tid,
    };
  }
}
