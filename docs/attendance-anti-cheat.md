# Attendance anti-cheat: what was built

24 December 2026 · attendance module (Albion) · based on [plan.md](plan.md)

## In short

A scan is now signed by the phone, works only once, and gets a risk score. The result is **present**, **needs review** or **refused**. Points alone never refuse a student: the professor decides the unclear cases.

## After pulling

1. `npm install`, `npm run db:migrate`, `npm run db:generate`. For test data also `npm run db:seed` (it clears the test students' scans and phones).
2. Phones registered before this change need **"Rivendos pajisjen"** once.

## How a scan works

If an open class asks for face, fingerprint or PIN, the student first confirms with a passkey (see below).

1. The page gets the location, then opens the camera and keeps the location up to date. When it has read the QR code it asks the server for a one-time challenge (`POST /api/attendance/challenge`, valid for 30 s, for that student only).
2. The browser signs the challenge, the QR token and the location with its own key.
3. The server runs the rules in this order. The first broken rule refuses the scan; the others add risk points.

| # | Rule | Refuses when | Points |
| --- | --- | --- | --- |
| 1 | `ActiveStudentRule` | The account is not active | |
| 2 | `EnrollmentRule` | Not enrolled in the course | |
| 3 | `BanRule` | Banned from this professor's sessions of the course (the professor sees the attempt) | |
| 4 | `DuplicateScanRule` | Already marked in this session (except in the second check and on the way out) | |
| 5 | `SignatureRule` (new) | No key, or a wrong signature | |
| 6 | `ChallengeRule` (new) | Challenge unknown, used or expired | |
| 7 | `EarlierAttemptsRule` (new) | Never | 20 after an attempt outside the location, 40 after one on another or someone else's phone (same session) |
| 8 | `GeofenceRule` | No location, GPS error over 100 m, or too far away | 40 when it fits only with more than 25 m of GPS error |
| 9 | `UserVerificationRule` (new) | The session asks for face, fingerprint or PIN, and there is no fresh confirmation | |
| 10 | `DeviceBindingRule` | The phone belongs to another student, or the student has another phone | 10 for a new phone, 40 after the first 14 days |

From **40 points** the scan needs review. The points are in `RiskSignal.js`, the threshold in `RiskScore.js`. They are starting values, to be tuned on cheat day.

## What each part does

- **Signing key** (`scan-key.js`, `ScanKey.js`): an ECDSA P-256 key pair in the browser's IndexedDB. The private key cannot be exported. The SHA-256 of the public key identifies the phone (`Device.deviceHash`). It replaces the plain id in localStorage, which could be copied.
- **One-time challenge** (`ScanChallengeStore.js`): a captured request cannot be sent again.
- **Passkey** (`PasskeyService.js`, `passkey.js`): for sessions with "Fytyra, gjurma ose PIN" on (Strict). The phone's unlock signs a server challenge and gives the page a one-time value for the next scan, valid for 2 minutes. Only the registered phone can add a passkey; "Rivendos pajisjen" removes it.
- **Camera only:** the box for typing the code is gone, because a code is easy to forward as text. If a camera does not work, the professor marks the student by hand.
- **GPS cap:** the phone reports its own error, so only 25 m of it counts. 140 m from a 50 m circle with a claimed error of 100 m now needs review; before, it was present.
- **Late registration:** the 14 days start at the semester start or the student's enrollment, whichever is later. A reset phone follows the same rule.
- **Name check** (`SpotCheckService.js`): picks a few students who scanned, more often those with risk points, for the professor to call. Who does not answer is marked absent.
- **Exit scan** (`AttendanceService.scan`): with "Skanim në dalje" on, a marked student's later scan stores when they left. The status does not change.
- **Review:** the professor sees **"Për shqyrtim"** in the live list, during and after the session. Confirm keeps the status. Reject needs a note, marks the student absent and forgets the phone if that scan registered it. Both are in the audit log.

## For the other modules

- **Reports (Amir):** done (24 December): headcount, risk points and reasons on every scan in the live list, and pair detection. The status stays PRESENT or LATE while a review is pending, so it counts as present until rejected. The roster endpoint now returns `reviewStatus`, `riskScore` and `riskReasons` for each record, for the live screen.
- **Justifications (Ermir):** done. The review queue is built, and a rejected scan is a normal absence, so it can be justified. Scan locations and IP addresses are erased after 30 days, and `attacks.test.js` tests every row of the plan's cheating table (24 December).
- **Students** see that a scan waits for review, but not the points or reasons.
- **Database:** migration `20261223120000_attendance_risk_review` adds three fields to `AttendanceRecord`; `20261223200000_attendance_passkeys` adds `Passkey`.

## What was tested

- 366 backend and 21 frontend tests; CI runs both.
- **A full class at once:** 300 made-up students scanning within 15 s and all at the same instant, every scan accepted (numbers in `CHANGES.md`, "Load test").
- A real Android phone on the hosted site (24 December): Strikt without location, passkey, Bluetooth on and off.
- Passkeys in headless Edge with a simulated phone unlock, on a temporary database: first time, second check, unlock refused, device reset. On the hosted site with a real iPhone and Android: creating the passkey and using it again, two codes in a row, and the second check.
- The real app and pages in headless Edge: scan, review and rejection on PostgreSQL 18; the GPS cap (faked location) and late registration on a temporary database.
- By hand: a second student in the same browser was refused as `DEVICE_SHARED`.
- **Not confirmed yet:** an accepted scan with location inside a real room, and a full class with real phones.

## What it does not stop

- **A forwarded QR code** when the location check is off (always on Relaxed, and wherever the location has no GPS position): 5-second codes and two codes in a row stop a forwarded photo, but a friend at home on a **live video call** can still scan with their own registered phone. Standard and Strict check the location.
- **A second browser or private tab** in the first 14 days, for a student with no phone yet. A website cannot recognise the hardware. An app could, but only if scanning on the website is switched off, so that waits until the university adopts Attendly.
- **A fake GPS app**, and **a friend holding your unlocked phone**. The headcount (on for Strict) shows that somebody is missing, and the name check (also Strict) helps to find who.
- **A review left open:** the new phone stays registered until the professor decides. Settle reviews before the next session.
- Clearing browser data deletes the key (Safari may do it after about a week without a visit). The student then needs a device reset.
- **A passkey does not prove presence:** someone at home can unlock their own phone. Location, the fast codes and the second check cover that. Anyone who knows the phone's PIN can also pass.
- Challenges are in the server's memory, so this assumes one backend instance.

## Showing it in the demo

1. **Shared phone:** scan as `dev-student`, then log in as `dev-student-2` in the same browser and scan. Refused and flagged.
2. **Late phone:** scan as `dev-student-3` in another browser. Goes to review; reject it.
3. **GPS:** first turn on "require location" for DEV101 in the admin area (reseeding turns it off again).

4. **Passkey:** choose **Strikt** for DEV101 in "Rregullat e skanimit" before opening the session. For a demo away from UBT, turn its location off.
