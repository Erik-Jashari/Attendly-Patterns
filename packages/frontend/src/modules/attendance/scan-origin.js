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
 * The phone's position, or null if the student refuses, the browser cannot tell, or it takes too long.
 * The server decides whether the course needs it.
 * @returns {Promise<{latitude: number, longitude: number, accuracy: number} | null>}
 */
export function getLocation({ timeoutMs = 10_000 } = {}) {
  if (!navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}
