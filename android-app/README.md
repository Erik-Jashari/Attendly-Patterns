# Android app

The Attendly website in a native shell (Capacitor), for one thing a website cannot do: listen for the Bluetooth signal of the professor's laptop. Login, camera, location and signing are the website's own code, so the app needs no separate update when the site changes.

The website keeps working for scanning without the app.

## How it works

1. The app opens the address in `capacitor.config.json` (`server.url`).
2. The student scans as on the website.
3. After an accepted scan the page calls `RoomListener.listen()` for 6 seconds, asks for a challenge, signs the codes and sends them (`packages/frontend/src/modules/attendance/room-signal.js`).

| Class | Does |
|---|---|
| `MainActivity` | Shows the site and registers the listener |
| `RoomListenerPlugin` | Asks for the Bluetooth permission, listens, returns `{ readings: [{ code, rssi }] }`. The signal's format is in [laptop-helper](../laptop-helper/README.md) |

## Build and install

Needs Android Studio (SDK 37) and Node 24. The phone needs USB debugging; on Xiaomi also "Install via USB".

```bash
npm install                 # in this folder; it is not part of the npm workspaces
npx cap sync android        # after changing capacitor.config.json
cd android
./gradlew installDebug      # or open this "android" folder in Android Studio and press Run
```

If Gradle finds no Java, set `JAVA_HOME` to `C:\Program Files\Android\Android Studio\jbr`. The APK is `android/app/build/outputs/apk/debug/app-debug.apk`; it can also be sent to a phone and opened there. It is a debug build: fine for the demo, not for publishing.

## Limits

- The app has its own signing key. A student who has already scanned in the phone's browser is refused in the app as another phone until the device is reset, and the other way round.
- Classes that ask for face, fingerprint or PIN (Strict) cannot be scanned in the app yet: Android's web view has no passkeys. Use the browser for them.
- Android 8 or later.
