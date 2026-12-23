import assert from 'node:assert/strict';
import { test } from 'node:test';
import { locationSteps, watchLocation } from '../src/modules/attendance/scan-origin.js';

/** A phone's geolocation, driven by the test. */
class FakeGeolocation {
  watching = false;
  watchPosition(onPosition, onError) {
    this.watching = true;
    this.position = (latitude, longitude, accuracy) => onPosition({ coords: { latitude, longitude, accuracy, speed: 1 } });
    this.error = (code) => onError({ code });
    return 7;
  }
  clearWatch(id) { this.watching = id !== 7; }
}

/** Whether the promise has already settled. */
const settled = (promise) => Promise.race([promise.then(() => true), new Promise((r) => setTimeout(r, 0, false))]);

test('location: ready with the first position; a scan later uses the newest one', async () => {
  const geolocation = new FakeGeolocation();
  const watch = watchLocation({ geolocation });
  assert.equal(await settled(watch.ready), false);
  assert.equal(watch.latest(), null);
  geolocation.position(42.1, 21.1, 80);
  await watch.ready;
  geolocation.position(42.2, 21.2, 10);
  assert.deepEqual(watch.latest(), { latitude: 42.2, longitude: 21.2, accuracy: 10 });
  watch.stop();
  assert.equal(geolocation.watching, false);
});

test('location: a refusal does not make the student wait, a weak signal does', async () => {
  const weak = new FakeGeolocation();
  const waiting = watchLocation({ geolocation: weak });
  weak.error(2);
  assert.equal(await settled(waiting.ready), false);
  weak.position(42.1, 21.1, 30);
  await waiting.ready;

  const refused = new FakeGeolocation();
  const watch = watchLocation({ geolocation: refused });
  refused.error(1);
  await watch.ready;
  assert.equal(watch.latest(), null);
});

test('location: after the timeout the camera opens anyway, and a late position still counts', async () => {
  const geolocation = new FakeGeolocation();
  const watch = watchLocation({ geolocation, timeoutMs: 5 });
  await watch.ready;
  assert.equal(watch.latest(), null);
  geolocation.position(42.1, 21.1, 30);
  assert.equal(watch.latest().accuracy, 30);
});

test('location: a browser without geolocation is ready at once', async () => {
  const watch = watchLocation({ geolocation: null });
  await watch.ready;
  assert.equal(watch.latest(), null);
  watch.stop();
});

test('blocked only when the location is not allowed, until a position arrives after all', async () => {
  let onPosition, onError;
  const geolocation = { watchPosition: (ok, error) => { [onPosition, onError] = [ok, error]; return 1; }, clearWatch: () => {} };
  const watch = watchLocation({ geolocation });
  onError({ code: 2 }); // no signal yet
  assert.equal(watch.blocked(), false);
  onError({ code: 1 });
  await watch.ready;
  assert.equal(watch.blocked(), true);
  onPosition({ coords: { latitude: 1, longitude: 2, accuracy: 3 } });
  assert.equal(watch.blocked(), false);
});

test('the steps to allow the location fit the phone', () => {
  assert.match(locationSteps('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)').join(), /Safari Websites/);
  assert.match(locationSteps('Mozilla/5.0 (Linux; Android 10; K)').join(), /ikonën majtas adresës/);
  assert.equal(locationSteps('Mozilla/5.0 (Windows NT 10.0)').length, 2);
});
