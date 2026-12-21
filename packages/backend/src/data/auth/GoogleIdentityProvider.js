import { UnauthenticatedError } from '../../common/errors/domain-errors.js';
import { IdentityProvider } from './IdentityProvider.js';

const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

/** "Sign in with Google". */
export class GoogleIdentityProvider extends IdentityProvider {
  /**
   * @param {{clientId: string, clientSecret: string, allowedDomains: string[]}} config
   * @param {typeof fetch} [fetchImpl]
   */
  constructor({ clientId, clientSecret, allowedDomains }, fetchImpl) {
    super({
      name: 'google',
      label: 'Google',
      identityType: 'GOOGLE',
      allowedOrganizations: allowedDomains,
      clientId,
      clientSecret,
      authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
      fetchImpl,
    });
  }

  checkIssuer(claims) {
    if (!GOOGLE_ISSUERS.has(claims.iss)) {
      throw new UnauthenticatedError('Google nuk e konfirmoi kyçjen. Provoni përsëri.');
    }
  }

  /** `hd` is the Google Workspace domain; personal Gmail accounts have none. */
  toIdentity(claims) {
    return {
      provider: this.identityType,
      subject: claims.sub,
      email: typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : null,
      emailVerified: claims.email_verified === true,
      organization: typeof claims.hd === 'string' ? claims.hd.toLowerCase() : null,
    };
  }
}
