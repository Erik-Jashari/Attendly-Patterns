# Laptop helper

A small Windows program for the professor's laptop. A web page cannot broadcast Bluetooth, so this program does it: it sends the session's room code, which changes every 10 seconds. The students' Android phones listen for it.

Without the program everything else in Attendly still works.

## Use it

**The first time on a laptop:** open the session, click **Lidh laptopin**, then **Shkarko programin**, and open the downloaded file. Its name carries the pairing code, so it connects by itself. The program is not signed, so Windows warns once: *More info* → *Run anyway*.

**After that:** opening a session starts the program and connects it. The browser may ask for permission to open it; "always allow" ends that. The button **Lidh laptopin** does the same by hand.

The window minimises itself while it sends and closes when the session ends. It turns Bluetooth on if it is off. If a professor closes it, it stays closed for that session.

**By hand,** if the link does not work: open the program and type the code under **Me kod**.

The program gets a token for that session's room code only. It never sees the professor's login. Connecting a second laptop disconnects the first.

## What it changes on the laptop

Only for the current Windows user, without administrator rights:

- a copy of itself in `%LOCALAPPDATA%\Attendly`, so it still works when the Downloads folder is emptied;
- the registry key `HKCU\Software\Classes\attendly`, so `attendly://` links open it;
- the last address, in `%APPDATA%\Attendly\adresa.txt`.

To remove it, delete those three. Any website can open an `attendly://` link, so one with another address than the saved one asks first.

## Build it

Needs Windows and the .NET SDK. The program runs on the .NET Framework 4.8 that is part of Windows 10 and 11, so it is one file of about 30 KB with nothing to install.

```bash
dotnet run                    # try it
dotnet build -c Release       # also copies it to packages/frontend/public, where the website offers it
```

**After changing the program, run the Release build and commit the new `packages/frontend/public/AttendlyNdihmesi.exe`:** CI and Docker do not build it.

Only `https://` addresses are accepted, and `http://` for the same computer (`http://localhost:5173`).

## What it broadcasts

Bluetooth LE manufacturer data, 14 bytes:

| Part | Value |
|---|---|
| Company id | `0xFFFF` (for tests and internal use) |
| Bytes 0–1 | `41 54` ("AT") |
| Bytes 2–13 | the room code, 12 bytes. The app sends it to the server as base64url (16 characters) |

Students' phones broadcast their own codes in the same format; only the server knows which code is whose.

## Classes

| Class | Does |
|---|---|
| `Launch` | Reads the code from the link or from the file name |
| `Installer` | The copy and the `attendly://` link |
| `HelperForm` | The window |
| `Broadcaster` | Asks for the next code, retries when the server does not answer, stops when the session ends |
| `AttendlyServer` | The two requests (`/api/attendance/helper/...` in `openapi.yaml`) |
| `RoomCodeBeacon` | Bluetooth |

There are no automatic tests for this program; CI runs on Linux and does not build it. The server side is tested in `packages/backend/tests/laptop-helper.test.js`.
