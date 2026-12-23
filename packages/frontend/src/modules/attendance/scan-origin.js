// Where a scan comes from: this browser's signature and the phone's position (anti-fraud).
import { scanPayload } from '@attendly/shared';
import { canHearRoom } from './room-signal.js';
import { signWithScanKey } from './scan-key.js';

/**
 * Signs the scan with this browser's key. The server binds the key to the first student who scans
 * with it. Clearing the browser data creates a new key, which the server sees as "another device".
 * @param {{challenge: string, token: string, location: object | null}} scan exactly what is sent to the server
 * @returns {Promise<{publicKey?: string, signature?: string}>}
 */
export async function signScan(scan) {
  try {
    localStorage.removeItem('attendly_device_id'); // the plain id used before the signing key
    return await signWithScanKey(scanPayload(scan));
  } catch {
    // No key possible (storage blocked, plain HTTP): the server refuses the scan with a clear message.
    return {};
  }
}

/**
 * Follows the phone's position while the student prepares and scans, so that sending a scan never
 * waits for the GPS (the QR code expires) and uses the newest position, not the first one.
 * @param {{timeoutMs?: number, geolocation?: Geolocation}} [options]
 * @returns {{ready: Promise<void>, latest: () => {latitude: number, longitude: number, accuracy: number} | null,
 *   blocked: () => boolean, stop: () => void}}
 *   `ready` resolves with the first position, when the student refuses, or after the timeout. `latest()` is
 *   null as long as there is no position; the server decides whether the course needs one. `blocked()` is true
 *   when the phone or the browser does not allow the location: waiting will not help, only its settings.
 */
export function watchLocation({ timeoutMs = 10_000, geolocation = globalThis.navigator?.geolocation } = {}) {
  if (!geolocation) return { ready: Promise.resolve(), latest: () => null, blocked: () => false, stop: () => {} };
  let latest = null;
  let blocked = false;
  let watchId;
  let timer;
  const ready = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    watchId = geolocation.watchPosition(
      ({ coords }) => {
        latest = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
        blocked = false;
        resolve();
      },
      (error) => {
        // Refused: no position will come. Other errors (no signal yet) may pass, so wait for the timeout.
        if (error.code !== 1) return;
        blocked = true;
        resolve();
      },
      { enableHighAccuracy: true, maximumAge: 30_000 },
    );
  });
  ready.then(() => clearTimeout(timer));
  return { ready, latest: () => latest, blocked: () => blocked, stop: () => geolocation.clearWatch(watchId) };
}

/**
 * How to allow the location on this phone. The iPhone's menus are named in English.
 * @param {string} [userAgent]
 * @param {boolean} [inApp] in the Android app the phone's settings decide, not a browser's
 * @returns {string[]} the steps
 */
export function locationSteps(userAgent = globalThis.navigator?.userAgent ?? '', inApp = canHearRoom()) {
  if (inApp) {
    return [
      'Ndizni vendndodhjen e telefonit.',
      'Te cilësimet e telefonit hapni Aplikacionet → Attendly → Lejet → Vendndodhja dhe lejojeni.',
      'Hapeni përsëri aplikacionin.',
    ];
  }
  const reload = 'Rifreskoni këtë faqe dhe provoni përsëri.';
  if (/iPhone|iPad/.test(userAgent)) {
    return [
      'Hapni Settings → Privacy & Security → Location Services dhe ndizeni.',
      'Po aty, te “Safari Websites” zgjidhni “While Using the App”.',
      'Në Safari, te menyja e faqes pranë adresës, hapni Website Settings → Location dhe zgjidhni “Allow”.',
      reload,
    ];
  }
  if (/Android/.test(userAgent)) {
    return [
      'Ndizni vendndodhjen e telefonit.',
      'Në shfletues, shtypni ikonën majtas adresës, hapni lejet e faqes dhe lejoni vendndodhjen.',
      reload,
    ];
  }
  return ['Lejoni vendndodhjen për këtë faqe te cilësimet e shfletuesit.', reload];
}
