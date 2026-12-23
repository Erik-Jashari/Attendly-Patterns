// Confirms the student with the phone's own unlock (face, fingerprint or PIN), for classes that ask for it.
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { passkeyPayload } from '@attendly/shared';
import { signWithScanKey } from './scan-key.js';

const browserPrompt = { supported: browserSupportsWebAuthn, register: startRegistration, confirm: startAuthentication };

/**
 * Opens the phone's prompt and sends the answer to the server. Must run directly from a tap:
 * Safari refuses the prompt otherwise. The first time it also creates the passkey, signed by this
 * phone's scan key so that the server knows it belongs to the phone that scans.
 * @param {{action: 'REGISTER' | 'CONFIRM', options: object}} request from startPasskey()
 * @param {{registerPasskey(body: object): Promise<string>, confirmPasskey(body: object): Promise<string>}} api
 * @param {{prompt?: typeof browserPrompt, sign?: typeof signWithScanKey}} [deps]
 * @returns {Promise<string>} the one-time value that the next scan must carry
 */
export async function confirmStudent({ action, options }, api, { prompt = browserPrompt, sign = signWithScanKey } = {}) {
  if (!prompt.supported()) {
    throw new Error('Ky shfletues nuk e mbështet konfirmimin. Kërkojini profesorit t’ju shënojë.');
  }
  const register = action === 'REGISTER';
  let response;
  try {
    response = await (register ? prompt.register : prompt.confirm)({ optionsJSON: options });
  } catch (err) {
    throw new Error(promptErrorText(err), { cause: err });
  }
  if (!register) return api.confirmPasskey({ response });
  // No signature possible (storage blocked): the server refuses with a clear message.
  const signed = await sign(passkeyPayload(response)).catch(() => ({}));
  return api.registerPasskey({ response, ...signed });
}

function promptErrorText(err) {
  // The browser gives the same error for "cancelled", "took too long" and "no such passkey here".
  if (err.name === 'NotAllowedError' || err.name === 'AbortError') {
    return 'Konfirmimi u anulua ose zgjati shumë. Provoni përsëri.';
  }
  return 'Telefoni nuk mund t’ju konfirmojë. Vendosni një kyçje ekrani (PIN, gjurmë ose fytyrë) ose kërkojini profesorit t’ju shënojë.';
}
