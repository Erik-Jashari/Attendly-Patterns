import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { passkeyPayload, ScanRejectReason } from '@attendly/shared';
import { InvalidInputError, InvalidStateError } from '../../common/errors/domain-errors.js';
import { ScanChallengeStore } from './ScanChallengeStore.js';
import { ScanKey } from './ScanKey.js';
import { ScanRejectedError } from './ScanRejectedError.js';

/**
 * Certificates (SHA-256) that our Android app is signed with. The same list is in the website's
 * .well-known/assetlinks.json, which tells Android that the app may use this site's passkeys.
 */
const ANDROID_CERTIFICATES = [
  '0F:41:F6:CB:47:A5:60:F7:57:E9:77:93:2A:EB:B8:FF:FB:97:C7:68:93:9C:DD:8B:22:10:3C:B0:43:7C:2C:F6',
];

/** What Android writes as the "address" of a passkey answer given inside an app. */
const androidOrigin = (certificate) =>
  `android:apk-key-hash:${Buffer.from(certificate.replaceAll(':', ''), 'hex').toString('base64url')}`;

/** ES256 (phones) and RS256 (Windows Hello). */
const ALGORITHMS = [-7, -257];
/** How long the student has to answer the phone's prompt. */
const PROMPT_MS = 120_000;

const NOT_VERIFIED = 'Konfirmimi nuk u verifikua. Provoni përsëri.';

/**
 * Passkeys (WebAuthn): the student confirms with the phone's own unlock (face, fingerprint or PIN).
 * The face or fingerprint never leaves the phone; the server only stores a public key.
 *
 * The confirmation comes before the scan, because a QR code lives only a few seconds. It gives the
 * browser a one-time value (`verification`) for the next scan, checked by UserVerificationRule.
 */
export class PasskeyService {
  #repository;
  #verifications;
  #challenges;
  #origins;
  #rpId;

  /**
   * @param {object} deps
   * @param {import('../../data/attendance/AttendanceRepository.js').AttendanceRepository} deps.repository
   * @param {ScanChallengeStore} deps.verifications shared with the UserVerificationRule
   * @param {string} deps.publicUrl the address students open; passkeys only work there
   * @param {string[]} [deps.androidCertificates] the app builds that may answer too
   * @param {ScanChallengeStore} [deps.challenges] the values the phone must sign
   */
  constructor({
    repository,
    verifications,
    publicUrl,
    androidCertificates = ANDROID_CERTIFICATES,
    challenges = new ScanChallengeStore(PROMPT_MS),
  }) {
    const { origin, hostname } = new URL(publicUrl);
    this.#repository = repository;
    this.#verifications = verifications;
    this.#challenges = challenges;
    this.#origins = [origin, ...androidCertificates.map(androidOrigin)];
    this.#rpId = hostname;
  }

  /**
   * What the browser must do before the student scans.
   * @param {string} studentId
   * @returns {Promise<{action: 'NONE' | 'REGISTER' | 'CONFIRM', options?: object}>} NONE when no open
   *   session of the student asks for it; otherwise the options for the browser's passkey prompt
   */
  async start(studentId) {
    if (!(await this.#repository.hasOpenSessionWithUserVerification(studentId))) return { action: 'NONE' };
    const passkey = await this.#repository.findPasskey(studentId);
    const { challenge } = this.#challenges.issue(studentId);
    // As bytes: the library would encode a string once more.
    const common = { rpID: this.#rpId, challenge: Buffer.from(challenge, 'base64url'), timeout: PROMPT_MS };
    if (passkey) {
      const allowCredentials = [{ id: passkey.id, transports: passkey.transports }];
      const options = await generateAuthenticationOptions({ ...common, allowCredentials, userVerification: 'required' });
      return { action: 'CONFIRM', options };
    }
    const student = await this.#repository.findStudent(studentId);
    const options = await generateRegistrationOptions({
      ...common,
      rpName: 'Attendly',
      userName: student.email,
      userID: new TextEncoder().encode(studentId), // the same after a reset, so the phone replaces the old passkey
      supportedAlgorithmIDs: ALGORITHMS,
      authenticatorSelection: {
        authenticatorAttachment: 'platform', // this phone, not a USB key or another phone
        residentKey: 'preferred',
        userVerification: 'required',
      },
    });
    return { action: 'REGISTER', options };
  }

  /**
   * Pre: the student has no passkey; the request is signed by the phone's scan key; that phone is the
   * student's registered one, or neither has been registered yet. So somebody who only knows the
   * password cannot add a passkey to a student who already scans.
   * Post: the passkey is stored. Creating it needed the phone's unlock, so it counts as confirmed.
   * @param {string} studentId
   * @param {{response: object, publicKey?: string, signature?: string}} proof
   * @returns {Promise<{verification: string, expiresAt: Date}>}
   */
  async register(studentId, { response, publicKey = null, signature = null }) {
    await this.#assertOwnPhone(studentId, response, publicKey, signature);
    const { credential } = await this.#verified(studentId, (expected) =>
      verifyRegistrationResponse({ ...expected, response, supportedAlgorithmIDs: ALGORITHMS }).then(
        ({ verified, registrationInfo }) => verified && registrationInfo,
      ),
    );
    const saved = await this.#repository.createPasskey({
      id: credential.id,
      studentId,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? [],
    });
    if (!saved) throw new InvalidStateError('Keni tashmë një çelës për konfirmim. Provoni përsëri.');
    return this.#issueVerification(studentId);
  }

  /**
   * Pre: the response is signed by the student's passkey, after the phone was unlocked.
   * @param {string} studentId
   * @param {{response: object}} proof
   * @returns {Promise<{verification: string, expiresAt: Date}>}
   */
  async confirm(studentId, { response }) {
    const passkey = await this.#repository.findPasskey(studentId);
    if (!passkey || passkey.id !== response.id) throw new InvalidInputError(NOT_VERIFIED);
    const { newCounter } = await this.#verified(studentId, (expected) =>
      verifyAuthenticationResponse({ ...expected, response, credential: passkey }).then(
        ({ verified, authenticationInfo }) => verified && authenticationInfo,
      ),
    );
    await this.#repository.touchPasskey(passkey.id, newCounter);
    return this.#issueVerification(studentId);
  }

  // ---------- helpers ----------

  /** Runs one library check; it throws on any mismatch (challenge, address, signature, no unlock). */
  async #verified(studentId, verify) {
    const info = await verify({
      expectedChallenge: (challenge) => this.#challenges.consume(challenge, studentId),
      expectedOrigin: this.#origins,
      expectedRPID: this.#rpId,
      requireUserVerification: true,
    }).catch(() => null);
    if (!info) throw new InvalidInputError(NOT_VERIFIED);
    return info;
  }

  async #assertOwnPhone(studentId, response, publicKey, signature) {
    const key = ScanKey.parse(publicKey);
    if (!key) throw new ScanRejectedError(ScanRejectReason.DEVICE_REQUIRED);
    if (!key.verify(passkeyPayload(response), signature)) throw new ScanRejectedError(ScanRejectReason.SIGNATURE_INVALID);
    const [device, owner] = await Promise.all([
      this.#repository.findDeviceByStudent(studentId),
      this.#repository.findDeviceByHash(key.fingerprint),
    ]);
    if (owner && owner.studentId !== studentId) throw new ScanRejectedError(ScanRejectReason.DEVICE_SHARED);
    if (device && device.deviceHash !== key.fingerprint) throw new ScanRejectedError(ScanRejectReason.DEVICE_MISMATCH);
  }

  #issueVerification(studentId) {
    const { challenge, expiresAt } = this.#verifications.issue(studentId);
    return { verification: challenge, expiresAt };
  }
}
