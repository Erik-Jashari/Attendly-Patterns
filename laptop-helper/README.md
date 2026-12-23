# Laptop helper

A small Windows program for the professor's laptop. A web page cannot broadcast Bluetooth, so this program does it: it sends the session's room code, which changes every 10 seconds. The students' Android phones listen for it.

Without the program everything else in Attendly still works.

## Use it

1. Open the session in Attendly and click **Lidh laptopin**. A code of six characters appears.
2. Type it into the program and click **Lidhu**. The address must be the one Attendly is opened with.
3. Leave the window open (it can be minimised) until the end of the class. It stops by itself when the session closes.

The program gets a token for that session's room code only. It never sees the professor's login. Pairing a second laptop disconnects the first.

## Build it

Needs Windows 10 (2004) or later and the .NET SDK 10 or later. From this folder:

```bash
dotnet run                                                                    # try it
dotnet publish -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true
```

`publish` makes one `AttendlyNdihmesi.exe` in `bin/Release/net10.0-windows10.0.19041.0/win-x64/publish`, which runs on a laptop without .NET. It is not signed, so Windows SmartScreen warns the first time.

Only `https://` addresses are accepted, and `http://` for the same computer (`http://localhost:3000`).

## What it broadcasts

Bluetooth LE manufacturer data, 14 bytes:

| Part | Value |
|---|---|
| Company id | `0xFFFF` (for tests and internal use) |
| Bytes 0–1 | `41 54` ("AT") |
| Bytes 2–13 | the room code, 12 bytes. The app sends it to the server as base64url (16 characters) |

## Classes

| Class | Does |
|---|---|
| `HelperForm` | The window |
| `Broadcaster` | Asks for the next code, retries when the server does not answer, stops when the session ends |
| `AttendlyServer` | The two requests (`/api/attendance/helper/...` in `openapi.yaml`) |
| `RoomCodeBeacon` | Bluetooth |

There are no automatic tests for this program; CI runs on Linux and does not build it. The server side is tested in `packages/backend/tests/laptop-helper.test.js`.
