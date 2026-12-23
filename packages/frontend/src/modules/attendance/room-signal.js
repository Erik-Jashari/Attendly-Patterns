// The Bluetooth signals of the professor's laptop and of classmates' phones, heard only inside the Android app (android-app/).
// It is extra evidence sent after the scan: whatever goes wrong here, the scan already counts.
import { proximityPayload } from '@attendly/shared';
import { getPeerCode, getScanChallenge, sendProximity } from './attendance-api.js';
import { signWithScanKey } from './scan-key.js';

/** The laptop sends about five messages a second, so this is plenty. */
export const LISTEN_MS = 6_000;
/** The server takes at most 400; a full class sends thousands in six seconds. */
const MAX_READINGS = 300;

/** The app's own part (RoomListenerPlugin); undefined in a browser. */
const nativeListener = () => globalThis.Capacitor?.Plugins?.RoomListener;

/** @returns {boolean} whether this page runs in the Android app */
export const canHearRoom = () => Boolean(nativeListener());

/**
 * Fewer readings that say the same: every code keeps an equal number, spread from its weakest to its strongest,
 * so its median stays about the same. The laptop's code is not lost among those of a hundred phones.
 */
export function condense(readings, max = MAX_READINGS) {
  if (readings.length <= max) return readings;
  const byCode = new Map();
  for (const { code, rssi } of readings) byCode.set(code, [...(byCode.get(code) ?? []), rssi]);
  // Two per code is the least that counts; with too many codes, the weakest go first.
  const codes = [...byCode].map(([code, values]) => [code, values.sort((a, b) => a - b)]);
  codes.sort(([, a], [, b]) => b.at(-1) - a.at(-1));
  const kept = codes.slice(0, Math.floor(max / 2));
  const each = Math.floor(max / kept.length);
  return kept.flatMap(([code, values]) => {
    if (values.length <= each) return values.map((rssi) => ({ code, rssi }));
    const step = (values.length - 1) / (each - 1);
    return Array.from({ length: each }, (_, i) => ({ code, rssi: values[Math.round(i * step)] }));
  });
}

/**
 * Lets classmates' phones hear this one for two minutes. Listening goes on without it (the class does not use it,
 * an older app, a phone that cannot send), unless the student refused Bluetooth: then nothing asks again.
 */
async function broadcastOwnCode(sessionId, listener, getCode) {
  try {
    const { code, broadcastMs } = await getCode(sessionId);
    await listener.broadcast({ code, ms: broadcastMs });
  } catch (err) {
    if (err.code === 'DENIED') throw err;
    console.warn('Not broadcasting:', err.message);
  }
}

/**
 * Broadcasts and listens, then reports the codes that were heard. Never throws, and a student is not told the result.
 * The challenge is asked for after listening, because it lives only 30 seconds.
 * @param {string} sessionId the session that was just scanned
 * @returns {Promise<void>}
 */
export async function reportRoomSignal(
  sessionId,
  {
    listener = nativeListener(),
    getCode = getPeerCode,
    getChallenge = getScanChallenge,
    sign = signWithScanKey,
    send = sendProximity,
  } = {},
) {
  try {
    await broadcastOwnCode(sessionId, listener, getCode);
    const readings = condense((await listener.listen({ ms: LISTEN_MS })).readings);
    if (readings.length === 0) return; // nothing to say: the same as no report
    const challenge = await getChallenge();
    const signed = await sign(proximityPayload({ challenge, sessionId, readings }));
    await send(sessionId, { ...signed, challenge, readings });
  } catch (err) {
    // Bluetooth off or not allowed, or the class does not use it.
    console.warn('Room signal not reported:', err.message);
  }
}
