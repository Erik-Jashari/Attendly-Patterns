import { createRemoteJWKSet, jwtVerify } from 'jose';
import { UnauthenticatedError } from '../../common/errors/domain-errors.js';

/**
 * @typedef {object} ExternalIdentity what an external login proves about the user
 * @property {string} provider       'MICROSOFT' | 'GOOGLE' (the IdentityProviderName in the database)
 * @property {string} subject        the provider's permanent id of the account
 * @property {string | null} email   lower-case
 * @property {boolean} emailVerified the provider guarantees that the account owns this email
 * @property {string | null} organization Microsoft tenant id / Google Workspace domain
 */

/**
 * An external login with OpenID Connect (Authorization Code flow + PKCE).
 *
 * Strategy (design pattern): AuthService/ExternalLoginService work with any IdentityProvider,
 * so adding or removing Microsoft/Google is one line in app.js.
 * Template Method (design pattern): identify() fixes the steps every provider shares
 * (exchange the code, verify the ID token's signature, audience, expiry and nonce); the
 * subclasses only fill in what differs, checkIssuer() and toIdentity().
 *
 * It belongs to the data layer because it talks to an external system, as repositories talk to
 * the database. It returns facts; the rules (who may log in) stay in the business layer.
 */
export class IdentityProvider {
  #clientId;
  #clientSecret;
  #authorizeEndpoint;
  #tokenEndpoint;
  #keys;
  #fetch;

  /**
   * @param {object} options
   * @param {string} options.name     the name in URLs, e.g. 'microsoft'
   * @param {string} options.label    shown on the login button, e.g. 'Microsoft'
   * @param {string} options.identityType 'MICROSOFT' | 'GOOGLE'
   * @param {string[]} options.allowedOrganizations tenants/domains that may log in; [] = any
   * @param {string} options.clientId
   * @param {string} options.clientSecret
   * @param {string} options.authorizeEndpoint
   * @param {string} options.tokenEndpoint
   * @param {string} options.jwksUri  the provider's public signing keys
   * @param {typeof fetch} [options.fetchImpl] replaceable in tests
   */
  constructor({
    name,
    label,
    identityType,
    allowedOrganizations,
    clientId,
    clientSecret,
    authorizeEndpoint,
    tokenEndpoint,
    jwksUri,
    fetchImpl = fetch,
  }) {
    if (new.target === IdentityProvider) throw new Error('IdentityProvider is abstract.');
    this.name = name;
    this.label = label;
    this.identityType = identityType;
    this.allowedOrganizations = Object.freeze(allowedOrganizations.map((org) => org.toLowerCase()));
    this.#clientId = clientId;
    this.#clientSecret = clientSecret;
    this.#authorizeEndpoint = authorizeEndpoint;
    this.#tokenEndpoint = tokenEndpoint;
    this.#keys = createRemoteJWKSet(new URL(jwksUri)); // fetched once, then cached and refreshed by jose
    this.#fetch = fetchImpl;
  }

  /** Where to send the browser to log in. */
  authorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
    const url = new URL(this.#authorizeEndpoint);
    url.search = new URLSearchParams({
      client_id: this.#clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'openid profile email',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return url.toString();
  }

  /**
   * The template method: the fixed order of steps after the provider sent the user back.
   * @returns {Promise<ExternalIdentity>}
   */
  async identify({ code, redirectUri, codeVerifier, nonce }) {
    const idToken = await this.#exchangeCode({ code, redirectUri, codeVerifier });
    const claims = await this.#verifyIdToken(idToken, nonce);
    this.checkIssuer(claims);
    return this.toIdentity(claims);
  }

  /** Hook: throw UnauthenticatedError if the token was not issued by this provider. */
  checkIssuer(_claims) {
    throw new Error('Not implemented');
  }

  /** Hook: @returns {ExternalIdentity} */
  toIdentity(_claims) {
    throw new Error('Not implemented');
  }

  /** The code is worth something only with our client secret and the PKCE verifier. */
  async #exchangeCode({ code, redirectUri, codeVerifier }) {
    let response;
    try {
      response = await this.#fetch(this.#tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: this.#clientId,
          client_secret: this.#clientSecret,
          code_verifier: codeVerifier,
        }),
      });
    } catch (err) {
      console.error(`${this.label} token request failed:`, err);
      throw new UnauthenticatedError(`${this.label} nuk u arrit. Provoni përsëri.`);
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body.id_token !== 'string') {
      console.warn(`${this.label} rejected the code:`, body.error, body.error_description);
      throw new UnauthenticatedError(`${this.label} nuk e konfirmoi kyçjen. Provoni përsëri.`);
    }
    return body.id_token;
  }

  /** Signature (provider's public keys), audience (our app), expiry, and the nonce of this login. */
  async #verifyIdToken(idToken, nonce) {
    let payload;
    try {
      ({ payload } = await jwtVerify(idToken, this.#keys, {
        audience: this.#clientId,
        clockTolerance: 60,
        requiredClaims: ['sub', 'iss', 'exp'],
      }));
    } catch (err) {
      console.warn(`${this.label} ID token rejected:`, err.code ?? err.message);
      throw new UnauthenticatedError(`${this.label} nuk e konfirmoi kyçjen. Provoni përsëri.`);
    }
    if (payload.nonce !== nonce) {
      throw new UnauthenticatedError(`${this.label} nuk e konfirmoi kyçjen. Provoni përsëri.`);
    }
    return payload;
  }
}
