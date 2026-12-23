// Where a scan comes from: this browser's signature and the phone's position (anti-fraud).
import { scanPayload } from '@attendly/shared';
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
 * @returns {{ready: Promise<void>, latest: () => {latitude: number, longitude: number, accuracy: number} | null, stop: () => void}}
 *   `ready` resolves with the first position, when the student refuses, or after the timeout. `latest()` is
 *   null as long as there is no position; the server decides whether the course needs one.
 */
export function watchLocation({ timeoutMs = 10_000, geolocation = globalThis.navigator?.geolocation } = {}) {
  if (!geolocation) return { ready: Promise.resolve(), latest: () => null, stop: () => {} };
  let latest = null;
  let watchId;
  let timer;
  const ready = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    watchId = geolocation.watchPosition(
      ({ coords }) => {
        latest = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
        resolve();
      },
      (error) => {
        // Refused: no position will come. Other errors (no signal yet) may pass, so wait for the timeout.
        if (error.code === 1) resolve();
      },
      { enableHighAccuracy: true, maximumAge: 30_000 },
    );
  });
  ready.then(() => clearTimeout(timer));
  return { ready, latest: () => latest, stop: () => geolocation.clearWatch(watchId) };
}
