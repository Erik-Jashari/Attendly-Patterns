// The Bluetooth signal of the professor's laptop, heard only inside the Android app (android-app/).
// It is extra evidence sent after the scan: whatever goes wrong here, the scan already counts.
import { proximityPayload } from '@attendly/shared';
import { getScanChallenge, sendProximity } from './attendance-api.js';
import { signWithScanKey } from './scan-key.js';

/** The laptop sends about five messages a second, so this is plenty. */
export const LISTEN_MS = 6_000;

/** The app's own part (RoomListenerPlugin); undefined in a browser. */
const nativeListener = () => globalThis.Capacitor?.Plugins?.RoomListener;

/** @returns {boolean} whether this page runs in the Android app */
export const canHearRoom = () => Boolean(nativeListener());

/**
 * Listens, then reports the codes that were heard. Never throws, and a student is not told the result.
 * The challenge is asked for after listening, because it lives only 30 seconds.
 * @param {string} sessionId the session that was just scanned
 * @returns {Promise<void>}
 */
export async function reportRoomSignal(
  sessionId,
  { listener = nativeListener(), getChallenge = getScanChallenge, sign = signWithScanKey, send = sendProximity } = {},
) {
  try {
    const { readings } = await listener.listen({ ms: LISTEN_MS });
    if (readings.length === 0) return; // nothing to say: the same as no report
    const challenge = await getChallenge();
    const signed = await sign(proximityPayload({ challenge, sessionId, readings }));
    await send(sessionId, { ...signed, challenge, readings });
  } catch (err) {
    // Bluetooth off or not allowed, or the class does not use it.
    console.warn('Room signal not reported:', err.message);
  }
}
