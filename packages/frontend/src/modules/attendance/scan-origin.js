// Where a scan comes from: this browser's device id and the phone's position (anti-fraud).

const DEVICE_KEY = 'attendly_device_id';

/**
 * A random id kept in this browser's storage, created on first use. The server stores only its hash
 * and binds it to the first student who scans with it. Clearing the browser data creates a new id,
 * which the server then sees as "another device".
 * @returns {string}
 */
export function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,128}$/.test(id)) {
      id = crypto.randomUUID().replaceAll('-', '');
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    // Storage blocked (e.g. strict private mode): the server refuses the scan with a clear message.
    return null;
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
