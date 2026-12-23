# Android app

The Attendly website in a native shell (Capacitor), for one thing a website cannot do: Bluetooth. It listens for the professor's laptop and for classmates' phones, and lets them hear this phone. Login, camera, location and signing are the website's own code, so the app needs no separate update when the site changes.

The website keeps working for scanning without the app.

## How it works

1. The app opens the address in `capacitor.config.json` (`server.url`).
2. The student scans as on the website.
3. After an accepted scan the page gets a random code and calls `RoomListener.broadcast()`: the phone sends it for two minutes, also while the student does something else. It has no name or device ID in it.
4. The page calls `RoomListener.listen()` for 6 seconds, asks for a challenge, signs the codes and sends them (`packages/frontend/src/modules/attendance/room-signal.js`).

| Class | Does |
|---|---|
| `MainActivity` | Shows the site, registers the listener and allows passkeys in the web view |
| `RoomListenerPlugin` | Asks for the Bluetooth permission, broadcasts one code, listens, returns `{ readings: [{ code, rssi }] }`. The signal's format is in [laptop-helper](../laptop-helper/README.md) |

## Build and install

Needs Android Studio (SDK 37) and Node 24. The phone needs USB debugging; on Xiaomi also "Install via USB".

```bash
npm install                 # in this folder; it is not part of the npm workspaces
npx cap sync android        # after changing capacitor.config.json
cd android
./gradlew installDebug      # or open this "android" folder in Android Studio and press Run
```

If Gradle finds no Java, set `JAVA_HOME` to `C:\Program Files\Android\Android Studio\jbr`. The APK is `android/app/build/outputs/apk/debug/app-debug.apk`; it can also be sent to a phone and opened there. It is a debug build: fine for the demo, not for publishing.

## Face, fingerprint or PIN (Strict classes)

The website's own passkey code runs in the app. Android and the server accept it only for app builds they know, by the certificate the APK is signed with:

- `packages/frontend/public/.well-known/assetlinks.json`: the site names the app (Android checks this)
- `ANDROID_CERTIFICATES` in `PasskeyService.js`: the server accepts answers from it

**Only the APK built on Albion's laptop is listed.** A debug build from another computer has another certificate: everything works in it except this. To add one, put its SHA-256 (`./gradlew signingReport`) in both places. A test checks that the server accepts every certificate in the file.

## Limits

- The app has its own signing key. A student who has already scanned in the phone's browser is refused in the app as another phone until the device is reset, and the other way round.
- Android 8 or later. Face, fingerprint or PIN also needs an up-to-date Android System WebView and a screen lock.
