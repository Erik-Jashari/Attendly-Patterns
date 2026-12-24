# Attendly v2: changes

Attendly v1 worked end to end, but only on seed data. Nothing could be created from the app, inactive users could still log in, a login token lasted 8 hours and could not be revoked, and nothing stopped a friend from scanning for you.

v2 turns it into a complete, secure product. There is an administrator who runs the university's data, a weekly timetable that creates the sessions, signed QR codes, hardened login with optional Microsoft/Google sign-in, and an audit log of every important action. The architecture style is unchanged: **layered** (`presentation → business → data`), enforced on every `npm run lint` by `eslint-plugin-boundaries`.

This file is updated after each phase of the work.

| Phase | Area | Status |
|---|---|---|
| 1 | Login and security | ✅ Done |
| 2 | Administrator area | ✅ Done |
| 3 | Sessions: timetable, signed QR, cancel/extend, projector | ✅ Done |
| 4 | Attendance: anti-fraud scanning | ✅ Done |
| 5 | Justifications and notifications | ✅ Done |
| 6 | Reports: Excel export, trends, at-risk students | ✅ Done |
| 7 | Real-time updates, 2FA, Docker, CI, installable app, API docs | ✅ Done |
| 8 | Sessions: security levels, faster codes, floating QR, second check | ✅ Done |
| 9 | Locations, departments and groups | 🔨 Step 1 (shared base), groups (Part A) and timetable and reports (Part B) done; the list per session in PDF and CSV is open |
| 10 | Professor rules: assistants, bans, payment warning, automatic timetable | 🔨 Database (Step 2) and Part C done; Part D next |

---

## Phase 1: Login and security

### Secure sessions instead of one long token
- **Before:** one JWT valid for 8 hours, kept in `localStorage`, impossible to revoke.
- **Now:** a short **access token valid for 15 minutes**, kept only in memory, plus a **refresh token** in an `httpOnly`, `SameSite=Strict` cookie that JavaScript cannot read.
  - The refresh token is replaced on every use (rotation) and stored only as a hash.
  - If an old refresh token is used again (a sign of theft), the whole chain of tokens is revoked.
  - Logging out, changing a password or deactivating a user ends the user's sessions right away.
- Classes: `TokenService`, `RefreshTokenRepository`, `common/auth/token.js`, `AuthGuard`.

### Hardened login
- Inactive users can no longer log in.
- After **5 wrong passwords the account is locked for 15 minutes**.
- Unknown emails take the same time to answer as known ones, so attackers cannot find out which accounts exist.
- **Password policy:** at least 10 characters, not a common password, and not based on the email.
- An admin-created account gets a temporary password and **must change it at first login**. Until then every other request is refused.
- **Forgot / reset password:** a one-time link valid for 30 minutes (stored hashed). The answer is always the same, so it doesn't reveal whether an email exists.
- Classes: `AuthService`, `PasswordPolicy`, `AccountLockedError`, `PasswordResetTokenRepository`, `ChangePasswordPage`, `ForgotPasswordForm`, `ResetPasswordForm`.

### Protection of the whole API
- **Security headers** (helmet) and a request size limit.
- **Rate limits** on login, refresh, password reset and scanning (e.g. at most 10 login attempts per account from one address per 15 min). For a whole address only **refused** logins (100) and page loads (120) count, so a class that shares the university Wi-Fi's address is not blocked.
- **Input validation** on every request with zod: wrong or extra fields are refused with a clear message before they reach the business layer.
- Files: `common/http/rate-limit.js`, `common/http/validate.js`, `app.js`.

### Audit log
- Logins, failed logins, lockouts, password changes and every administrator action are recorded: who, what, when and from which IP.
- Classes: `AuditService`, `AuditAction`, `AuditRepository`.

### Optional "Sign in with Microsoft / Google"
- Standard OpenID Connect with PKCE, `state` and `nonce`. The ID token's signature is checked against the provider's public keys.
- **It never creates accounts.** It only links a provider identity to an existing user with the same verified email.
  - Microsoft: only from trusted tenants.
  - Google: only verified emails, optionally restricted to the university domain.
- **Switching it on or off = adding or removing its keys in `.env`.** Without keys the button disappears, and password login always works. This matters because registering an app with UBT's Microsoft tenant was not possible.
- Classes: `IdentityProvider` (base), `MicrosoftIdentityProvider`, `GoogleIdentityProvider`, `ExternalLoginService`, `PendingLoginStore`.

---

## Phase 2: Administrator area

A new **ADMIN** role manages everything that used to exist only in the seed script.

| Page | What the admin can do |
|---|---|
| **Users** | Search and filter; create students, professors and admins (with a temporary password); edit; activate or deactivate; reset a password; unlock; unlink a Microsoft/Google account |
| **CSV import** | Import a whole class of students from a CSV file. **All or nothing:** if one row is wrong, nothing is imported and each wrong row is reported with its line number. Optionally downloads the temporary passwords |
| **Courses** | Create and edit courses: semester, credits, max absences, justification deadline, late tolerance, "require location" |
| **Enrollments** | Enroll students by email or student number, one by one or by CSV (also all or nothing), and drop them |
| **Locations** | Each campus once: name, the start of its group names, and **GPS position + radius** (with a "use my location" button) for the location check of scans |
| **Rooms** | Location, room name and capacity. The same name may exist in two locations |
| **Semesters** | Start and end dates and **holidays** (no sessions are created on them) |
| **Audit log** | Filterable, paginated view of the audit log |

- The tabs start with the overview: Universiteti, Përdoruesit, Lëndët, Orari, Semestrat, Lokacionet, Sallat, Departamentet, Grupet, Auditimi.
- Each page keeps its list short, and the rarer things open on demand:
  - **Users:** one **"Menaxho"** button per row opens the user's data and the account actions that apply to them (new password, unlock, reset device, reset 2FA, unlink, deactivate), each with a line that says when it is needed.
  - **Courses:** the edit form and the student list open one at a time; enrolling is behind **"Shto studentë"**.
  - **Audit log:** actions are written in Albanian ("Kyçje e dështuar"), suspicious ones are highlighted, and the code, object, values and IP address are behind **"Detaje"**.
- Every admin action is recorded in the audit log.
- Classes: `UserAdminService`, `CourseAdminService`, `CampusAdminService`, `StudentCsvImporter`, `CsvTable`, `AdminAuditService`, the `Admin*Repository` classes, `AdminRoutes`, and the frontend pages in `frontend/src/common/admin/`.

---

## Phase 3: Sessions

### Weekly timetable → sessions are generated, not typed in
- The admin builds the semester's **weekly timetable**, e.g. "DEV101, Monday 10:00–11:30, room A1".
- Saving a lesson creates its sessions for every teaching week of the semester, **skipping holidays** (since Phase 10; before, one click on "Gjenero seancat" did it).
- **Clashes are refused:** two lessons in the same room at the same time, or one professor in two places.
- Changing a lesson in the timetable **moves its future sessions with it**. Deleting it removes only the future sessions; the ones that already took place are kept.
- The admin can also add one-off **make-up sessions** outside the timetable.
- Classes: `TimetableSessionFactory`, `SessionsService`, `AdminTimetablePage`.

### Session lifecycle with the State pattern
- A session is now **SCHEDULED → OPEN → CLOSED**, or **SCHEDULED → CANCELLED**.
- Each status is its own class, and that class alone decides what may happen next:
  - only a scheduled session can be opened or cancelled;
  - only an open session accepts scans and can be closed;
  - closed and cancelled are final.
- Classes: `SessionState`, `ScheduledState`, `OpenState`, `ClosedState`, `CancelledState`, `ClassSession`.

### Cancel and extend
- The professor (or admin) can **cancel** a scheduled session with a reason. Nobody is marked absent for a cancelled session.
- Other parts of the system can react to a cancellation through the new `SessionCancelledListener` (Phase 5 uses it to notify the students).
- A running or scheduled session can be **extended** ("+15 min") when the lesson runs over.
- Both actions are recorded in the audit log.

### Signed QR codes
- Every QR code now carries a **signature that only the server can produce** (HMAC-SHA256).
- A fake or mistyped code is rejected **before the database is even asked**, so guessing codes cannot put load on the server.
- Class: `QrTokenFactory`.

### Rooms are real data
- A session now points to a **room record** (in a location with a GPS position and radius, see Phase 9) instead of a room name typed as text.
- Each session also keeps its **late tolerance** (copied from the course) and records when it was opened and closed.
- Phase 4 uses the position for the location check.

### Projector mode
- Fullscreen view for the classroom projector: the rotating QR code next to a **large live counter** such as **"23 / 41 marked"**.

---

## Phase 4: Attendance: scans you can't fake

In v1 a student could send the QR code to a friend at home, or a friend could scan for them. Now every scan says where it comes from, and the professor sees what looks wrong.

### Location check (geofence)
- For a course with **"require location"** on, or a session whose security level checks location (Phase 8), the phone must be **on the campus of the room**: distance to the location's point ≤ the location's radius + the phone's GPS accuracy, of which **at most 25 m** counts. The phone reports its own accuracy, so it could simply claim a large error.
- A scan that only fits with a larger error (up to 100 m) is accepted but **needs review**. Further away it is refused and flagged.
- The page gets the location **before** it opens the camera and keeps it up to date, so a scan is sent the moment the code is read.
- A scan without a location, or with accuracy worse than **100 m**, is refused with a clear message ("allow location", "turn on GPS").
- If the location has no GPS position yet, the check is skipped (there is nothing to compare with).
- Class: `GeofenceRule` (haversine distance).
- When the phone or browser **blocks the location**, the scan page says so before the scan and shows the steps to allow it on an iPhone or Android.

### One phone per student, one student per phone
- The browser keeps a **signing key that cannot be exported** (ECDSA P-256, in IndexedDB) and signs every scan with it. The server checks the signature and stores only the key's fingerprint. The key replaces the plain device id, which could be copied to another phone.
- A scan whose signature does not match its data is refused and flagged.
- Each scan also signs a **one-time challenge** from the server (`POST /api/attendance/challenge`, 30 seconds, one student), so a captured request cannot be sent again.
- The student's first successful scan **registers** the phone.
- A scan from **another phone** is refused until the admin presses **"Rivendos pajisjen"** (the student got a new phone).
- A phone **already registered to another student** is refused: this is the "friend scans for you" case.
- Classes: `SignatureRule`, `ScanKey`, `ChallengeRule`, `ScanChallengeStore`, `DeviceBindingRule`. The last one runs last, so only a scan that passed every other check registers a phone.

### Face, fingerprint or PIN before the scan (passkeys)
- Sessions with **"Fytyra, gjurma ose PIN"** on (Strict, or chosen in the "Advanced" list, Phase 8) ask the student to unlock the phone before the camera opens. It comes first because a QR code lives only seconds. The student then has 2 minutes for one scan; the second check asks again.
- The first time creates a **passkey** (WebAuthn) on the phone. The face or fingerprint never leaves it: the server stores a public key.
- Only the student's registered phone can add the passkey, so a friend who just knows the password cannot. **"Rivendos pajisjen"** removes the passkey too.
- A scan without the confirmation is refused (`VERIFICATION_REQUIRED`). If a phone cannot do it, the professor marks the student by hand.
- It works in the Android app too: the site names the app in `.well-known/assetlinks.json`, and the server accepts that app's certificate besides the site's address.
- Classes: `PasskeyService`, `UserVerificationRule`, `PasskeyController`; frontend `passkey.js`.

### Every attempt is logged, suspicious ones are flagged
- Every scan, accepted or refused, is written to the scan log with the reason, the location, the device and the IP.
- Attempts that look like cheating are **flagged**: another student's phone, the student's account on another phone, or a scan from outside the room.
- The professor sees them in a **"Tentativa të dyshimta"** panel next to the live list.
- **After 30 days the exact location and the IP address are erased** from the scan log, for privacy: at startup, then every hour. The attempt stays, with its result, reason and distance from the room.
- Class: `ScanLocationCleaner`.

### Attack tests
- `packages/backend/tests/attacks.test.js` tries every row of the cheating table in `docs/plan.md` against the real services (with in-memory data), so CI fails if a protection stops working.
- Tests named **KNOWN LIMIT** show attacks that are still accepted. When a new check stops one, its test must be changed.

### Risk score: present, needs review or refused
- Every check returns **points and a reason**. A broken rule still refuses the scan. Otherwise the points are added up, and from **40 points** the scan **needs review**. Points alone never refuse a student: the professor decides.

| Signal | Points |
|---|---|
| First scan from a new phone, in the first two weeks | 10 |
| First scan from a new phone, later | 40 |
| Earlier attempt from outside the room, same session | 20 |
| Earlier attempt from another or someone else's phone, same session | 40 |
| Location fits only with more than 25 m of GPS error | 40 |

- The professor sees these scans under **"Për shqyrtim"**, with the reasons, during the lesson and after it. **Confirm** keeps the status; **reject** needs a note, makes the student absent and forgets the phone if this scan registered it. Both go to the audit log.
- The live list shows the **risk points and reasons of every scan**, also those below 40. Hidden on courses that only save unusual scans (Relaxed).
- Until then the student counts as present (or late), so the reports do not change. The student is told that the scan will be reviewed, but not the reasons.
- **Late registration:** the two weeks start at the semester start or the student's enrollment in the course, whichever is later. After that a new phone (also after "Rivendos pajisjen") goes to review, because a friend's second browser or private tab looks exactly like a new phone.
- Classes: `RiskSignal`, `RiskScore`, `EarlierAttemptsRule`, `AttendanceService.reviewRecord`, `ReviewPanel`.

### Bluetooth evidence (server, laptop helper and Android app)
- The professor's laptop broadcasts a **room code** that changes every 10 seconds. After an accepted scan, the student's phone reports the codes it heard and how strong they were, in a **separate signed request**. The scan itself did not change.
- The median signal gives **strong**, **some** or **no** evidence. No evidence never counts against a student: the website and iPhones cannot send any.
- If **another class's laptop** is at least 10 dB louder than the student's own, the scan goes to review with 40 points. A decision the professor has already made stays.
- **Laptop helper:** a small Windows program ([laptop-helper](laptop-helper/README.md)) does the broadcasting. The session page gives a six-character code (five minutes, one use); the program exchanges it for a token that is good only for that session's room code, so it never sees the professor's login.
- **Nothing to type:** the first time, the session page offers the program for download (32 KB) with the code in its file name, so opening it connects it. Afterwards opening a session starts it through an `attendly://` link. The code can still be typed by hand.
- The switch "Bluetooth nga laptopi juaj" is on for Standard and Strict. Only the Android app can report; no report never counts against a student.
- The professor's list shows the evidence under the student's name ("Bluetooth: afër laptopit" or "në rrethinë", with the signal). No evidence shows nothing.
- **Android app** ([android-app](android-app/README.md)): the website in a native shell that also listens for 6 seconds after an accepted scan. The website itself still scans without it.
- **Between students** (switch "Bluetooth mes studentëve", on for Standard and Strict, needs the laptop's switch too): after the scan the app also broadcasts its own random code for two minutes. A student who cannot hear the laptop is connected when **two** classmates who are connected heard them, or were heard by them, at most four steps from the laptop. The professor sees "Bluetooth: pranë shokëve të klasës" and the number of classmates.
- Friends together somewhere else hear only each other, so they are never connected. Again, no connection means no evidence, never absent.
- Evidence belongs to one scan: when a record is deleted and the student scans again, the old signal is gone.
- Classes: `ProximityService`, `ProximityEvidence`, `PeerCodeStore`, `ClassmateLinks`, `RoomCodeStore`, `ProximityController`, `ProximityRoutes`, `HelperPairingStore`, `LaptopHelperService`, `LaptopHelperController`, `LaptopHelperRoutes`, `LaptopHelperPanel`, `RoomListenerPlugin`; `room-signal.js`.

### The professor can correct attendance
- The live list now shows **every enrolled student**: who scanned (and when), who was marked by hand, and who is still missing.
- The professor can **mark a student by hand** (e.g. a dead phone) or **change a status** (e.g. absent → present), during the lesson or after it is closed ("Prezenca" button on a closed session).
- **A note is required** every time, and every change goes to the **audit log** with the old and the new status.
- An **excused** absence cannot be changed by hand: it comes from an approved justification (Phase 5).
- Each record now says **how it was made**: QR scan, by hand (with who and why), or by the system (absences created when the session closes).

### Other changes
- "Late" now uses each session's own late tolerance (copied from the course) instead of a fixed 15 minutes.
- Attendance now throws the shared domain errors. A refused scan is a `ScanRejectedError` with code `SCAN_REJECTED` and a `reason` the frontend can show.
- Classes: `GeofenceRule`, `DeviceBindingRule`, `ScanRejectedError`, `ScanContext`, `AttendanceService` (`markManually`, `changeStatus`, `getSessionRoster`, `getFlaggedAttempts`, `resetDevice`), `AttendanceRepository`, `LiveAttendanceList`, `FlaggedAttemptsPanel`, `ScanPage`.

---

## Phase 5: Justifications and notifications

In v1 the justifications module existed only in the design: an absence could never be excused from the app. Now the student sends an excuse with a document, the professor decides, and both are told.

### The student justifies an absence
- New page **"Arsyetimet"**: every absence, with its deadline and a **"Arsyeto"** button while the deadline is open.
- The student writes a reason (10–1000 characters) and may attach a **PDF, JPG or PNG up to 5 MB** (a doctor's note, a photo).
- Rules:
  - only the student's **own, unexcused** absence;
  - only within the course's **deadline** (`justificationDeadlineDays` after the session, until the end of that day);
  - only **one** justification per absence.
- **The file type is checked from the file's content, not its name.** A renamed `.html` or `.exe` is refused. The file name is cleaned.
- Class: `JustificationDocument`.

### The professor decides
- New professor page **"Arsyetimet"**, with the justifications of **the students of their groups only** (see Phase 9, Part B), in two lists: *Në pritje* (waiting) and *Të vendosura* (decided).
- **Approve** (optional comment): the absence becomes **EXCUSED** through the attendance module, so the reports count it as excused.
- **Reject**: a comment is required, and the student sees it.
- The document opens only for **the student who sent it and the professor of their group**.
- Both decisions go to the audit log.
- If the professor changed the absence by hand in the meantime, approving is refused with a clear message. If excusing fails for any reason, the justification goes back to waiting, so the two never disagree.

### Justification lifecycle with the State pattern
- **PENDING → APPROVED** or **PENDING → REJECTED**. Both decisions are final.
- Each status is its own class. Only `PendingState` allows a decision; the others refuse it in one place.
- Two professors deciding at the same moment cannot both win (compare-and-set in the database).
- Classes: `JustificationState`, `PendingState`, `ApprovedState`, `RejectedState`, `Justification`, `JustificationsService`.

### Notifications (new shared area)
- A **bell** in the header with the number of unread notifications, the latest notifications, and "mark all as read". Clicking a notification opens its page.
- Who is told what:
  - a new justification → the professor of the student's group;
  - a decision → the student, with the professor's comment;
  - a cancelled session → every enrolled student, with the date, time, room and reason.
- The same text also goes **by email**. Each user can turn emails off in the bell.
- **Email through an Adapter:** `SmtpEmailSender` (nodemailer) is used when `SMTP_HOST` is set; otherwise `ConsoleEmailSender` prints the email to the server console. The rest of the app does not know which one runs.
- A failing email is logged and never undoes the notification or the action that caused it.
- Classes: `NotificationService`, `NotificationsRepository`, `SmtpEmailSender`, `NotificationBell`.

### Observers instead of direct calls
- `JustificationsService` only knows the `JustificationObserver` interface. `NotificationObserver` implements it and turns the events into notifications. It is registered in `app.js`.
- `NotificationService` listens for cancelled sessions through `SessionCancelledListener`, so the sessions module still imports nobody.

---

## Phase 6: Reports: Excel, trends and early warnings

In v1 the reports module answered one question: the table of a course for a period. Now the professor also sees **who is in trouble and how attendance moves over time**, the admin sees the whole university, and students are warned **before** they lose the course.

### Excel export
- A third download button, **"Shkarko Excel"**, next to CSV and PDF.
- The workbook has a heading (course, period, rate, students over the limit) and a table with a frozen header, filters, percentages stored as real numbers (Excel can sort and chart them) and **coloured rows** for students near or over the limit.
- **This is the point of the Strategy pattern:** `XlsxReportExporter` is one new class plus one line in `app.js`. `ReportsService` did not change for it.
- Class: `XlsxReportExporter` (library `exceljs`).

### The professor's course dashboard
At the top of the reports page, for the chosen course, over every closed session up to today:
- **Four headline numbers:** average attendance, closed sessions, students near the limit and over it.
- **Students at risk** (next to the trend): over the limit first, then the most absences. Each row shows absences / limit and the state as a written label (never colour alone).
- **Weekly trend:** a line chart of the attendance rate per week (weeks start on Monday). Hovering a week shows its sessions and counts, and **"Shfaq si tabelë"** shows the same numbers as a table.
- **Heatmap by weekday and start hour** (collapsed until opened): darker = higher attendance, so weak slots (e.g. Thursday mornings) stand out. Hovering or focusing a cell shows its numbers.
- The **report for a period** (student table and the Excel, PDF and CSV downloads) is its own card at the end; its dates apply only to that card.
- The charts use `recharts` and load only when a reports page is opened, so the scan page on a phone stays light.
- Classes: `CourseTrends`, `ReportsService.getCourseTrends` and `getAtRiskStudents`, `CourseInsights`, `TrendsChart`, `AttendanceHeatmap`, `AtRiskTable`, `CourseReportPanel`.

### The admin's university overview
- New admin tab **"Universiteti"**: the average attendance, the number of courses, students near the limit and over it, then one table with a row per course: its attendance rate as a bar (lowest first, so problems stand out), its professors, students and closed sessions, and how many students are at risk.
- Classes: `CourseOverview`, `ReportsService.getUniversityOverview`, `UniversityOverviewPage`, `CourseRateBar`.

### Students who always scan together
- The course page lists pairs who scanned **within 10 seconds of each other in at least 80% of their shared classes** (five or more), under "Skanojnë gjithmonë bashkë".
- In a full class many scans are close by chance. `PairDetector` measures how common that is in each session and reports a pair only when chance does not explain it.
- **It is a hint, not proof:** friends who sit together do the same honestly. It adds no risk points.
- Classes: `PairDetector`, `ReportsService.getScanPairs`, `ScanPairsTable`.

### Early warnings about the absence limit
- After **every new absence** (a session closes and the missing students become ABSENT, or the professor marks someone ABSENT by hand), the student's standing is checked:
  - **near the limit** (WARNING): the student is told how many absences are left, or that one more puts them over;
  - **over the limit**: the student is told; **the first time**, the professor of their group is told too (remembered in `Enrollment.overLimitNotifiedAt`, forgotten when the student is no longer over at a later absence);
  - otherwise nothing is sent.
- The warning arrives in the bell (and by email, if the student wants it) and opens "Prezenca ime". The numbers come from the reports module, so the warning always agrees with the reports.
- **Observer:** the attendance module now announces new absences through the `AbsencesRecordedListener` interface and knows nothing about reports. `AbsenceLimitWarner` (reports) implements it and is registered in `app.js`. A failing listener is logged and never undoes the absences.
- Classes: `AbsencesRecordedListener`, `AttendanceService.addAbsencesRecordedListener`, `AbsenceLimitWarner`, `ReportsService.getLimitStandings`.

### Other changes
- `AttendanceRepository.createAbsentForMissing` now returns the students who really got a new absence (a second close returns none), so a warning is never sent twice for the same session.
- `app.js` starts the session scheduler after every listener is registered, so even the first automatic close at startup reaches every observer.
- The seed adds five weeks of closed DEV101 sessions (Monday 10:00 and Wednesday 12:00), so the charts have data and two students start near the limit.

---

## Phase 7: Live updates, two-factor login and delivery

The last phase makes the professor's screen **live** without polling, protects staff accounts with a **second login factor**, and makes the system easy to **run, check, install and integrate**.

### Live session page (Server-Sent Events)
- The professor's session page no longer asks the server every few seconds. It opens **one stream** per session (`GET /api/sessions/:id/events`), and the server pushes:
  - `state`: the session opened, was extended, closed (also by the scheduler) or cancelled;
  - `token`: a new QR code, the moment the old one expires;
  - `attendance`: a student scanned, the professor changed a record, absences were created on close, a justification made a record EXCUSED;
  - `flagged`: a suspicious scan attempt.
- The QR code, the "marked: n / m" list and the suspicious-attempts panel all update within a moment of the event. The three polling loops are gone.
- The stream is read with `fetch` (not `EventSource`), so it still sends the login token. It reconnects by itself (1 s, 2 s, 5 s, 10 s, 15 s), and a `: ping` every 25 s keeps proxies from closing it. Several components on the page share **one** connection.
- Only the session's own professor can open its stream. The same check now also applies to `GET /api/sessions/:id/qr`: before this phase **any** professor could read any session's QR code.
- **Publish–Subscribe:** `EventHub` (in `common/realtime`) is a small in-memory message hub. Sessions and attendance publish to the topic `session:<id>` through an injected publisher and know nothing about HTTP or who listens. A failing listener never breaks a scan or a close.
- Classes: `EventHub`, `SessionEventStream`, `SessionsController.events`, `SessionsService.getOwnSession`; frontend `session-events.js`, `useSessionEvents`. Shared constants `SessionEventType` and `sessionTopic`.

### Two-factor login (authenticator app)
- **Admins must** use 2FA, and **professors may** turn it on under **"Siguria"** (the old "Fjalëkalimi" button: password + 2FA on one page). Students do not use it. The required roles are set with `MFA_REQUIRED_ROLES`.
- Login: the right password (or Microsoft/Google) now answers with a **short-lived MFA token** (5 min) instead of a session. The 6-digit code from the app then starts the session. The refresh cookie is set only after the code.
- First login of an admin: the page shows a **QR code** for Google/Microsoft Authenticator (and the key to type in by hand), then asks for the first code.
- Security rules:
  - a code is accepted **only once** (the last used time step is stored);
  - wrong codes count as failed logins, so the **same lockout** (5 → 15 min) stops guessing;
  - turning 2FA off needs the **password and a current code**, and is refused where 2FA is required;
  - the secrets are stored **encrypted** (AES-256-GCM, key from `MFA_ENCRYPTION_KEY` or derived from `JWT_SECRET`);
  - an MFA token is not accepted as a login token, and the other way round.
- The admin can **"Rivendos 2FA"** (lost phone) on the users page; the user is logged out everywhere and a required role sets it up again at the next login. If no admin can log in: `npm run mfa:reset -w @attendly/backend -- <email>`.
- Enabling, disabling and resetting 2FA are in the audit log.
- Classes: `TotpService` (library `otplib`), `MfaService`, `AuthService.finishLogin`, `UserAdminService.resetMfa`; frontend `MfaLoginStep`, `TwoFactorPanel`, `TotpSetupCode`.

### Run it with Docker
- `docker compose up --build` starts PostgreSQL, the backend (it applies the migrations at start) and the frontend served by nginx, on **http://localhost:8080**. Test data: `docker compose exec backend npm run db:seed`.
- nginx forwards `/api` to the backend with buffering off, so the live stream works through it.
- New setting `TRUST_PROXY` (default `loopback`; `uniquelocal` in Docker), so rate limits and the audit log see the real client IP behind nginx.
- **A visitor can no longer invent an IP address.** nginx uses only the last address in `X-Forwarded-For`, the one Tailscale adds, and replaces the header before the backend sees it.
- **Security headers on the pages** (the API already had them): a Content Security Policy that runs only the app's own scripts, HSTS, a Permissions-Policy (camera and location only for Attendly itself), and protection against being shown inside another site. A missing file under `/assets/` still answers 404.
- Files: `docker-compose.yml`, `docker/backend.Dockerfile`, `docker/frontend.Dockerfile`, `docker/nginx.conf`, `.dockerignore`.

### Continuous integration
- `.github/workflows/ci.yml` runs on every push to `main` and every pull request: `npm ci`, `prisma generate`, `npm run lint` (with the layer rules), the backend tests and the frontend build. The tests use in-memory fakes, so CI needs no database.

### Installable app (PWA)
- Students can **add Attendly to the home screen** and open it like an app (own icon, no browser bar). The app's files are cached, so it opens fast; **the API is never cached**, attendance is always live.
- New icon (navy square, QR corners, green check) as `favicon.svg` and PNGs. The page language is now `sq`.
- Library: `vite-plugin-pwa`.

### API documentation
- `packages/backend/openapi.yaml` describes all 86 endpoints (bodies, roles, errors, the event stream). It is served as interactive docs at **`/api/docs`** and as JSON at `/api/docs/openapi.json`.
- A test fails if a route exists in the code but not in `openapi.yaml`, so the docs cannot fall behind.

### Other changes
- The seed turns 2FA off for the test accounts, so every reseed starts with the admin's first-time setup.
- The English UI toggle (optional in the plan) was not done.

---

## Phase 8: Scanning security levels

A professor now decides **how strict** a course's scanning is, under the new tab **"Rregullat e skanimit"**.

### Three levels and an "Advanced" list

| | Relaxed | Standard (default) | Strict |
|---|---|---|---|
| The code changes every | 10 s | 5 s | 5 s |
| Two codes in a row | no | yes | yes |
| Scanning stays open | the whole class | the whole class | 20 min |
| "Late" after | course setting | course setting | 10 min |
| Location checked | no | yes | yes |
| Surprise second check | no | no | yes |
| Headcount | no | no | yes |
| Name check | no | no | yes |
| Exit scan | no | no | no |
| Face, fingerprint or PIN | no | no | yes |
| List of unusual scans | hidden | shown | shown |
| Bluetooth from the professor's laptop | no | yes | yes |
| Bluetooth between students | no | yes | yes |
| Floating QR window | yes | yes | yes |

- Picking a level sets every switch. Changing one shows **"Custom, based on …"** with an undo.
- Checks that are not built yet (campus network, deciding every unusual scan) are shown greyed with the reason and stay off.
- If the administrator requires location for a course, the professor cannot turn it off.
- The rules are **copied onto the session when it opens**. A change applies from the next session.

### Two codes in a row
- The QR says that a second code is needed. The phone reads one, waits for the next and sends both.
- The server accepts them only if they belong to the same session, were made one right after the other and the newer one is still valid. **One forwarded photo is no longer enough.**
- The extra time a code is accepted after it expires went from 5 s to **3 s**.
- The "type the code by hand" box on the scan page was removed: nobody can type a code that lives 5 seconds. The professor can still mark a student by hand.
- The phone now reads its location **before** opening the camera, so no time is lost after the scan.

### Scanning can close before the class ends
After the set minutes the code no longer creates new records. The professor's page shows when this happens.

### Floating QR window
A small always-on-top window with the QR, so late students can scan while the slides are shown (Chrome and Edge, using Document Picture-in-Picture). It closes when the session closes.

### Surprise second check
- Attendly picks a random moment between 35% and 85% of the remaining lesson (none if less than 9 minutes are left). The professor can also start it with **"Nise tani"**.
- For 3 minutes the professor's page and the floating window ask the students to scan again. The page then shows **who did not**.
- It never changes attendance by itself: the professor decides.

### Headcount
- The professor types how many students are in the room, and Attendly compares it with the students marked as there (by scan or by hand). **More marked than people** is a warning: somebody was marked without being there. It is the only check that also catches a **friend holding your unlocked phone**.
- The comparison keeps the number marked at the moment of the count. When it changes later, the page asks for a new count.
- It works only while the session is open, never changes attendance, and every count is in the audit log. A closed session shows the last count.
- On for Strict; a professor can switch it on for the other levels.
- Classes: `HeadcountService`, `HeadcountRepository`, `HeadcountController`, `HeadcountPanel`.

### Name check ("Kontroll me emra")
- **"Zgjidh emra"** picks three students who scanned, and the professor calls them. The headcount says that somebody is missing; this helps to find **who**, also when a friend holds your unlocked phone.
- The choice is random, but risk points raise the chance (10 points double it, 40 make it five times as likely). The panel does not show the points, because students may see the screen.
- **"Këtu"** notes the answer, and that name is not picked again. **"Nuk u përgjigj"** marks the student absent with a note, exactly like a change by hand: it can be corrected in the list and is in the audit log.
- Students marked by hand, or who already scanned out, are not picked. Only while the session is open. On for Strict.
- Classes: `SpotCheckService`, `SpotCheckPicker`, `SpotCheckController`, `SpotCheckRoutes`, `SpotCheckPanel`.

### Exit scan ("Skanim në dalje")
- A marked student scans the same QR code again when leaving. Attendly keeps the time and shows the professor **how many minutes** each one stayed, counted from the start of the lesson, and after the class who did not scan out.
- The student scans the usual way, and all the scan checks run again. The last scan counts. A repeated scan within a minute is refused as before, so scanning twice by mistake is not an exit.
- It also works after scanning has closed for new students. During the second check a scan only confirms presence.
- It never changes attendance by itself. Off on every level: the professor switches it on under "Të avancuara".
- Classes: `AttendanceService.scan`, `DuplicateScanRule`, `CheckOutPanel`; `useMarkedStudents.js`, `minutesAttended` in `packages/shared`.

### Load test (24 December)
300 made-up students and the professor's open page, through nginx, all in Docker on one laptop. Made with a script, not real phones, so the camera, the GPS and the Wi-Fi are not in it.

| Rush | Accepted | Server's answer (median / slowest) | Whole class |
|---|---|---|---|
| Arriving over 15 s | 300 of 300 | 0.4 s / 0.9 s | 16.5 s |
| All at the same instant | 300 of 300 | 1.6 s / 1.9 s | 7.4 s |
| Exit scan over 15 s | 300 of 300 | 0.3 s / 0.5 s | 16.4 s |

**Logging in is slower than scanning**, because checking a password is slow on purpose (about 20 a second). From one address, 300 logins over 30 s took 0.2 s each at most; within 5 s the slowest waited 14 s. All were accepted. Before the login limits were changed, 200 of 300 were refused.

### Main classes
- Sessions: `SecurityPolicyFactory`, `SessionsService` (`startSecondCheck`, `getSecondCheck`, `confirmSecondCheck`, `getCourseSecurities`, `saveCourseSecurity`), `QrToken`, `QrTokenFactory`; frontend `SecuritySettingsPage`, `SecondCheckPanel`, `ScanCodeCollector`, `floating-window.js`, `second-check.js`.
- Attendance: `AttendanceService.scan` handles the second check and the closed scan window; `DuplicateScanRule`, `GeofenceRule` and `ScanContext` were adjusted.
- Shared: `ScanCode`, `SecurityLevel`, `SECURITY_LEVELS`, `SECURITY_SETTINGS`.
- Saving the rules and starting the second check are in the audit log.

### Docker secrets
- `docker compose up` used to fail without a `.env`: the default QR secret was shorter than the code requires. The default login secret was also written in the repository.
- Now neither has a default. Missing secrets are made at the first start and kept in the `secrets` volume (`SECRETS_DIR`, `common/config/secrets.js`), and in Docker or production the repository's example values are refused.
- Checked with the real containers, without a `.env`, on 24 December.

---

## Phase 9: Locations, departments and groups

The admin sets up the university once and then picks from lists. Step 1 is the shared base; Part A (groups, scanning, visits) and Part B (timetable, sessions, reports) build on it. The rules are in `docs/attendly-locations-groups-prompt.md`.

### Step 1: what works now
- **Locations** ("Lokacionet"): UBT Dukagjini, Ferizaj, Peja and Prizren, each with one GPS point and radius for the whole campus. Rooms belong to a location and have no GPS point of their own: the rooms are next to each other, and phone GPS indoors cannot tell them apart.
- **The location check** uses the location of the session's room.
- **Deleting** a location with rooms or groups, or a room in use, is refused.
- `ClassSession` gives its `location` and its `groups` (id, name, direction). Generated sessions copy the groups of their lesson. **No groups means the whole course**, as before.
- **Scanning rules are per professor and course**, so two professors of one course do not overwrite each other. Rules saved by an admin go to every professor of the course.

### Part A, piece 1: departments and groups
- **"Departamentet"**: departments with their years, and the directions of each year. **"Grupet"**: groups, each at one location, in one year and in one of its directions or none.
- Choosing a location fills in its group prefix and the admin types the rest. The location is never worked out from the name.
- A group name is unique in one year at one location. Anything in use cannot be deleted.
- Classes: `StructureAdminService`, `AdminStructureRepository`, `AdminStructureController`, `AdminDepartmentsPage`, `AdminGroupsPage`.

### Part A, piece 2: courses and students in groups
- **Courses** are assigned to groups. Ticking a year or a direction selects all its groups at once.
- **"Krijo edhe lëndën e ushtrimeve"** also creates the exercise course (code + "U", name + "(ushtrime)"): the same groups, professors and settings, its own sessions and absences, and 0 credits because they belong to the lecture. Later the two are changed separately.
- **Home group** of each student, in the user form and in the CSV (`grupi`; also `lokacioni` or `viti` when several groups have that name). It replaces the program and year typed as text. Professors get their department from the list.
- **Enrollments follow the group**: changing a student's group or a course's groups updates them (`GroupEnrollmentService`). What an admin did by hand stays: a course added, or a student taken out of a course.

### Part A, piece 3: following a lecture with another group
- **Closing a session** marks only the students of its groups absent. A session without groups still covers the whole course.
- **A visit** (a scan, or a mark by hand, in a session of other groups) replaces one missed session of the student's own group: the same course, the same week (Monday to Sunday), the earliest one first. The missed session becomes `COVERED`, before or after it closes.
- **If the visit is rejected or changed to absent, the absence comes back** and the limit warning is checked again. Another visit of that week takes its place if there is one.
- **What counts**: `getRecords` and `getStudentRecords` leave out an absence in another group's session (a rejected visit would otherwise be a second absence), and a visit in a week whose own session was attended or replaced (a lecture counts once). `getRecords(..., { all: true })` gives every record.
- The professor can change a replaced session to present, but not to absent: only the visit decides that. A student of another group cannot be marked absent by hand.
- The home group is saved on every record, so a later change of group does not alter old records.
- Classes: `SameWeekVisitPolicy` is the whole rule, in one place without the database; `VisitService` applies it to the stored records; `AttendanceService` calls it after every change. No new pattern.

### Part A, piece 4: the list and the scan message
- **The professor's live list** has one section per group with its count, and "Grupe të tjera" at the end: home group, direction, location and the professor who usually teaches them the course (the one with the most sessions for that group).
- **After scanning** with another group, the student reads that the lecture counts, and with which group. "Prezenca ime" shows with which group, professor and date a missed session was followed (a small addition in the reports module).

### Part B, piece 1: lessons for groups
- **The lesson form** in "Orari" goes from the top and each choice filters the next: location → room → department → year → direction → groups → course → professor → day and time. The one-off session uses the same form.
- **Only courses that all chosen groups share** can be picked. A lesson may have groups of several directions: the direction only filters the list, and the chosen groups stay. Changing the location starts the groups again.
- **A course that is assigned to groups needs at least one group.** Without groups the form offers only courses that have none (like DEV101), and the lesson is for the whole course as before.
- **The same course, professor, room, day and time is one lesson with one QR code.** Entering it again for another group adds the group to it, and to its sessions that are already generated.
- **Clashes:** besides the room and the professor, a group cannot be in two lessons at once. One-off sessions are now checked too, against the sessions of that day (before, they were not checked at all).
- The timetable and the list of sessions show the groups.
- Classes: `LessonClashRules` holds these rules for weekly lessons and one-off sessions, without the database; `SessionsService`, `SessionsRepository`, `LessonFields`, `AdminTimetablePage`. No new pattern.

### Part B, piece 2: the counter and the cancellation notice
- **The "12 / 40" counter** (projector and floating window) and the number of students on each session card are for the session's groups. A session without groups still counts the whole course.
- **Students of other groups** are counted next to it ("+ 2 nga grupe të tjera"), so the counter can no longer pass its total because of visitors.
- **Cancelling a session** tells only the students of its groups, in the app and by email.
- The professor's page shows the groups of each session.
- Classes: `SessionsService`, `SessionsRepository` (`countStudents`), `NotificationService`, `NotificationsRepository`, `ProfessorSessionPage`, and `onCountChange(own, guests)` of `LiveAttendanceList` (a small change in the attendance module). No new pattern.

### Part B, piece 3: reports per group
- **Whose student is it?** The professor who has a weekly lesson with the student's home group in that course. A group without a weekly lesson belongs to whoever conducted most of its sessions, so one session taken over by a colleague changes nothing. A student without a group, or in a group nobody teaches in the course, belongs to every professor of it, and a course without groups works as before.
- **A professor's report covers their own groups**: the students sorted by group, with group and direction columns, and the percentage of each group. The headline numbers, the trend, the heatmap, the students at risk and the pairs follow the same rule.
- **Both professors see a visit.** In the report of the student's own professor it counts as attended ("Me grup tjetër" says how many were). In the other professor's report the student is listed under **"Nga grupe të tjera"**, with group, professor and date, and **changes no percentage**.
- An old record stays with the group the student had then: when a student changes group, the row moves to the new professor and the old group's percentage stays.
- PDF and CSV have the new columns too; the PDF is now landscape.
- Classes: `CourseTeaching` (sessions module) is the only place that decides who teaches which group, offered by `ISessionsService.getTeaching()`; `ProfessorScope` (reports) decides which students, records and guests one report covers; `ReportsService`, `AttendanceReport`, `StudentSummary`, `ReportsRepository`, `CourseReportPanel`. No new pattern.

### Part B, piece 4: one row per student per session
- The Excel file has a second sheet, **"Sipas seancave"**: date, time, course, student, home group, the group they followed it with, professor and status, with filters and real dates.
- It has the professor's own students in every session, and everybody who was in the sessions the professor conducted. A visit is therefore in both professors' files. A rejected visit is in neither: the student was not there and did not have to be.
- **Only in Excel for now:** in a PDF the list would be dozens of pages, and a CSV file holds one table.
- Classes: `XlsxReportExporter` and `ReportsService`. No new pattern.

### Part B, piece 5: warnings and justifications go to one professor
- When a student goes over the limit, and when a student sends a justification, only the professor of their home group is told, not every professor of the course.
- **The same professor decides.** Another professor of the course no longer sees the justification, cannot open the document (often medical) and cannot approve or reject it. A decision stays in the list of the professor who made it, also if the student changes group later.
- The inbox shows the student's group.
- Classes: `AbsenceLimitWarner`, `JustificationsService`, `JustificationObserver` (it now gets the professors who decide), `NotificationObserver`, `JustificationsRepository`. No new pattern.

### Step 1: ready in the database, used by the next parts
- Departments, years, directions and groups; groups on courses, lessons and sessions; the student's home group. A group may have no direction even when its year has some (GFE).
- `COVERED`, a new attendance status: missed, but followed with another group in the same week. The record points to the visit (`coveredBy`), and a visit covers at most one session. It is not an absence, so counts of `ABSENT` need no change.
- `Enrollment.source`: `GROUP` enrollments follow the home group, `MANUAL` ones stay when the group changes.

### Main classes
- `CampusAdminService`, `AdminCampusRepository`, `AdminCampusController`; `GeofenceRule`; `ClassSession`, `TimetableSessionFactory`, `SessionsRepository`; frontend `AdminLocationsPage`, `AdminRoomsPage`. No new pattern.

---

## Phase 10: Professor rules, bans, payments and the automatic timetable

The rules are in `docs/attendly-professor-rules-prompt.md`.

### Step 2: ready in the database, used by the next parts
- **Assistants**: `User.staffType`. The role stays `PROFESSOR`, so the permissions are the same.
- **Bans**: `CourseBan`, one row per course, professor and student. Lifting a ban deletes the row; the audit log keeps the history.
- **Payment**: `User.paymentOverdue`, yes or no. Only the student and the admin may see it, so never return it to a professor.
- **Teaching weeks**: `Semester.teachingWeeks`, 12 for a new semester. Existing semesters kept their full length.
- **Moved lessons**: `TimetableMove` is the rule (which weeks, new day, time and room), and `ClassSession.moveId` marks each moved session.
- **`ClassSession.originalDate`** is the lesson's normal day and stays the same when a session moves. A session is unique by lesson and original date. **Code that creates a session with a `timetableSlotId` must set it**, or the database cannot stop duplicates. `TimetableSessionFactory` does.
- **Absence limits**: `CourseSecurity.absenceLimit` (`COURSE`, `OWN` with `ownMaxAbsences`, or `NONE`). `Enrollment.overLimitNotifiedAt` is for telling the professor only once.

### Part C: assistants, bans and payments
- **Assistants**: the admin picks "Profesor" or "Asistent" in the user form. An assistant can do everything a professor can. The type is only for display: `professorName()` and `roleText()` in `packages/shared/src/staff.js` write it. **Use `professorName()` wherever a professor's name is shown**, and select `staffType` in the query.
- **Bans**: a professor bans a student from their own sessions of one course, in the live list or in the report, with a reason of 3–300 characters that the student sees. `BanRule` runs right after `EnrollmentRule`, so a refused scan never registers a phone, and it also covers the exit scan and the second check. The professor sees the refused scan at once among the suspicious scans.
- The professor who banned or an admin (in the user's form) lifts the ban. The student is notified of both, and both are in the audit log.
- Attendance from before the ban stays. Sessions missed because of it are normal absences, but `AttendanceService` does not announce them, so nobody gets a limit warning. The professor can still mark a banned student by hand.
- **Payment**: the admin marks a student in the user form, or many with a CSV of student numbers (`POST /api/admin/users/payment-marks`), which first shows how many will change. An unknown number stops the whole file.
- The mark never refuses a scan. The student's page asks for it separately (`GET /api/attendance/payment`) after the scan is saved, and on "Prezenca ime". No answer to a professor contains it.
- Classes: `BanRule`, `BanService`, `BanRepository`, `BanController`, `BanRoutes`; `BanControl`, `PaymentWarning`, `PaymentMarksPanel`, `StudentBans`.

### Part D, piece 1: the automatic timetable
- A semester has **teaching weeks** (12 by default), counted from its start date. 12 weeks are 84 days, so every weekday comes 12 times. Holidays are skipped and not made up for. The end date can be later, for the exams.
- **Saving a lesson creates all its sessions**, changing or deleting it updates the future ones, and so does changing the start, end, weeks or holidays of the semester. "Gjenero seancat" and `POST /api/sessions/timetable/generate` are gone.
- Sessions that were opened, closed or cancelled never change, and their week gets no second session. A changed session keeps its id. Nothing is created in the past.
- **Clashes** are now also checked against the real sessions of each day, so against one-off and moved ones. If one day clashes, nothing is saved, and the message says what is there and when. A changed semester is checked before it is saved.
- `TimetableUpdater` compares what `TimetableSessionFactory` plans with the sessions that exist, **by week**: a lesson takes place once in a week.

### Part D, piece 2: moving a lesson
- In "Orari", click a lesson and then **"Zhvendos për disa javë…"**: the new day, time and room, the first week, and 1 week, some weeks or the rest of the semester. Afterwards the lesson is back at its normal time by itself.
- A session stays in its own week, because visits are matched by week. The move is refused if the room, the professor or a group is busy.
- The professor and the students of the lesson's groups get **one notification** with the old and the new time (`LessonMovedListener` → `NotificationService`).
- "Orari" shows "E zhvendosur" on the lesson with the new time, and on each moved session with its normal time.
- In a week with several moves the newest counts. **Moving a lesson to its normal time undoes a move.** Changing the lesson's own day, time or room ends a move that has no end; temporary moves stay.
- The day that counts for holidays is the new one: a session moved onto a holiday does not take place, and the admin sees how many.

### Part D, piece 3: absence limits per professor
- On "Rregullat e skanimit" a professor picks for each course: the course's limit, an own number, or **no limit**. It counts at once and sends nothing by itself.
- **No limit**: absences are recorded and shown, but nobody is warned, and the student is near or over the limit nowhere.
- `CourseTeaching.maxAbsencesOf(groupId)` is **the only place that decides which limit counts**: the one of the professor of the student's home group. Do not read `course.maxAbsences` for this. If a professor and an assistant teach the group, the professor's counts; of several professors, the lowest number. Reports, exports, the at-risk list, "Prezenca ime", the admin overview and `AbsenceLimitWarner` all use it.
- The professor is told at the first absence over the limit, not exactly at "limit + 1", which a lowered limit can skip.
- A student with no absences is never near the limit, also when it is 0 or 1.
- Classes: `TimetableUpdater`, `LessonMovedListener`, `lesson-records.js`; `MoveLessonForm`.

---

## Design patterns

| Pattern | Where | Problem it solves |
|---|---|---|
| **Singleton** | `Database` | One shared database connection for the whole server |
| **Strategy** | `IdentityProvider` subclasses | Microsoft and Google login are interchangeable; adding another provider changes no other class |
| **Strategy** | `ScanRule` subclasses, run by `ScanValidator` | Each scan check is its own class; rules are added in `app.js`. Phase 4 added `GeofenceRule` and `DeviceBindingRule` without changing `AttendanceService` |
| **Strategy** | `ReportExporter` (CSV, PDF, Excel) | New export formats without changing `ReportsService`. Phase 6 added `XlsxReportExporter` with one line in `app.js` |
| **Template Method** | `IdentityProvider.identify()` | The OpenID Connect steps are written once; providers only fill in their own checks |
| **State** | `SessionState` and its 4 subclasses | The rules for what a session may do live in one place per status |
| **State** | `JustificationState` → `PendingState`, `ApprovedState`, `RejectedState` | Only a pending justification can be decided, checked in one place |
| **Factory** | `QrTokenFactory`, `TimetableSessionFactory` | One place knows how signed QR codes and the sessions of a semester, also the moved ones, are made |
| **Factory** | `SecurityPolicyFactory` | One place turns a level plus changed settings into the rules a session runs with, and decides what a professor may change |
| **Observer** | `SessionClosedListener`, `SessionCancelledListener`, `LessonMovedListener` | Sessions tells attendance (absences) and notifications (a cancelled session, a moved lesson) without importing them |
| **Observer** | `JustificationObserver` → `NotificationObserver` | Justifications tells others when a justification is submitted or decided; who listens is chosen in `app.js` |
| **Observer** | `AbsencesRecordedListener` → `AbsenceLimitWarner` | Attendance announces new absences without knowing reports; reports warns students near or over the limit |
| **Adapter** | `EmailSender` → `SmtpEmailSender`, `ConsoleEmailSender` | The app sends email the same way whatever the email service is; SMTP is switched on by `.env` |
| **Facade** | `AdminAuditService` | The admin area reaches the audit log through one admin service, as the layering rules require |
| **Publish–Subscribe** | `EventHub` (`common/realtime`) | Sessions and attendance announce live events per session; the professor's open streams receive them without the modules knowing about HTTP or each other |

## Architecture

- The layers are unchanged: `presentation → business → data → PostgreSQL`. A layer only calls the layer below it.
- Modules talk to each other only through their business services. `npm run lint` fails the build if any import breaks these rules.
- The four modules are still **sessions, attendance, reports and justifications**.
- New **shared areas** (not modules): `auth`, `admin`, `audit` and `notifications`. Like the modules, each has a folder in every layer.
- `common/realtime` (the `EventHub`) and `common/http/api-docs.js` are shared infrastructure, like the rest of `common`.

## Database changes

| Migration | What it adds |
|---|---|
| `20261218231423_auth_security` | Optional password (for SSO-only accounts), lockout fields, `mustChangePassword`, 2FA fields, `UserIdentity`, `RefreshToken`, `PasswordResetToken`, `AuditLog` |
| `20261219000000_admin_rooms_semesters` | `Room`, `Semester` (with holidays); `Course` gets a semester relation, `lateAfterMinutes` and `requireLocation`. Existing semester names were converted to `Semester` rows |
| `20261219120000_sessions_timetable` | `TimetableSlot`; `ClassSession` gets a room relation (existing room names were converted to `Room` rows), `timetableSlotId`, `lateAfterMinutes`, `openedAt`, `closedAt`, `cancelReason`, and status `CANCELLED` |
| `20261219180000_attendance_antifraud` | `Device` (one per student, hash unique), `ScanAttempt` (every scan with result, reason, flag, location, device, IP); `AttendanceRecord` gets `method` (QR / MANUAL / SYSTEM), `markedById` and `note`. Existing absences were marked SYSTEM |
| `20261219200000_justifications_notifications` | `Notification`; `User.emailNotifications`; `Justification` gets `reviewComment` and copies of `studentId`, `courseId`, `sessionId` (filled from the record for existing rows) |
| `20261220100000_totp_replay_guard` | `User.totpLastStep` (the last accepted 2FA code, so it cannot be used twice) |
| `20261223100000_sessions_security_levels` | `CourseSecurity` (level and changed settings per course), `SecondCheckConfirmation`; `ClassSession` gets `security` (the rules copied at opening) and `secondCheckAt` |
| `20261223120000_attendance_risk_review` | `AttendanceRecord` gets `reviewStatus` (PENDING / CONFIRMED / REJECTED, empty when no review is needed), `riskScore` and `riskReasons` |
| `20261223200000_attendance_passkeys` | `Passkey` (one per student: credential id, public key, counter) |
| `20261224180000_reports_headcount` | `Headcount` (the professor's last count of a session, with the number of marked students at that moment) |
| `20261224210000_attendance_check_out_spot_check` | `AttendanceRecord` gets `leftAt` (the exit scan) and `calledAt` (answered in a name check), both optional |
| `20261224230000_locations_groups` | `Location` (each different building became one, its circle covering its rooms' old circles; a room without a building but with a GPS point got its own), `Department` (from the professors' text), `StudyYear`, `Direction`, `StudyGroup`, `CourseGroup`, `TimetableSlotGroup`, `SessionGroup`; `User` gets `homeGroupId` and `departmentId`, `Enrollment` gets `source`, `AttendanceRecord` gets `homeGroupId`, `coveredById` and status `COVERED`; `CourseSecurity` is per course and professor (copied to every professor of the course; rules of a course nobody ever taught are dropped) |
| `20261225000000_professor_rules` | `CourseBan`, `TimetableMove`; `User` gets `staffType` and `paymentOverdue`, `Semester` gets `teachingWeeks` (existing semesters keep their full length), `ClassSession` gets `originalDate` (filled from the date for timetable sessions) and `moveId`, `CourseSecurity` gets `absenceLimit` and `ownMaxAbsences`, `Enrollment` gets `overLimitNotifiedAt` |

All migrations keep the existing data. Phase 6 needed no database change.

## Upgrade notes

1. From the root: `npm install`, then `npm run db:migrate`, `npm run db:generate` and `npm run db:seed`.
2. New optional settings in `packages/backend/.env` (see `.env.example`):
   - `PUBLIC_URL`
   - `QR_SIGNING_SECRET`
   - `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT`, `MICROSOFT_ALLOWED_TENANTS`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_ALLOWED_DOMAINS`
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (without `SMTP_HOST`, emails are printed to the server console)
   - `MFA_REQUIRED_ROLES` (default `ADMIN`; empty = nobody), `MFA_ENCRYPTION_KEY`
   - `TRUST_PROXY` (default `loopback`)
3. Test accounts (password `attendly123`):
   - `dev-admin@attendly.test` (sets up 2FA at the first login: have an authenticator app ready)
   - `dev-professor@attendly.test`
   - `dev-student@attendly.test`, `dev-student-2@attendly.test`, `dev-student-3@attendly.test`
4. API changes:
   - Login now returns a 15-minute token and sets a refresh cookie.
   - A session's `room` is now an object (`room.name`) instead of text; its GPS position is in `location`.
   - `POST /api/attendance/scan` takes `{ token, challenge, publicKey, signature, location: { latitude, longitude, accuracy } }`; the signature covers `scanPayload()` from `@attendly/shared`. Phones registered with the old `deviceId` need "Rivendos pajisjen" once. A refused scan answers 400 with `code: "SCAN_REJECTED"` and a `reason`.
   - New professor endpoints: `GET /api/attendance/sessions/:id/roster`, `GET /api/attendance/sessions/:id/flagged`, `POST /api/attendance/sessions/:id/records`, `PATCH /api/attendance/records/:id`, `POST /api/attendance/records/:id/review`.
   - New admin endpoint: `POST /api/admin/users/:id/reset-device`.
   - New: `/api/justifications` (`GET /mine`, `POST /` as multipart with `recordId`, `reason` and an optional `document`, `GET /?status=PENDING|DECIDED`, `POST /:id/approve`, `POST /:id/reject`, `GET /:id/document`).
   - New: `/api/notifications` (`GET /`, `POST /:id/read`, `POST /read-all`, `PUT /preferences`).
   - Reports: `GET /api/reports/courses/:id/export` also accepts `format=xlsx`. New professor endpoints `GET /api/reports/courses/:id/trends` and `GET /api/reports/courses/:id/at-risk`; new admin endpoint `GET /api/reports/university`.
   - Login (`POST /api/auth/login`, `POST /api/auth/exchange`) may answer `{ mfaRequired, setup, mfaToken }` instead of a session. New: `POST /api/auth/mfa/setup`, `POST /api/auth/mfa`, `GET /api/auth/mfa`, `POST /api/auth/mfa/enroll`, `POST /api/auth/mfa/enroll/confirm`, `POST /api/auth/mfa/disable`, admin `POST /api/admin/users/:id/reset-mfa`.
   - New: `GET /api/sessions/:id/events` (Server-Sent Events) and the docs at `/api/docs`.
   - Phase 8: run `npx prisma migrate deploy` in `packages/backend`, then `npm run db:generate` from the root. No new `.env` settings or packages.
   - Phase 8: a course with no saved rules now runs on **Standard**: two 5-second codes, and location is checked when the room has a GPS position. Set the room positions correctly, or turn location off for the course. The seeded DEV101 has it off.
   - Phase 8: new endpoints `GET /api/sessions/security`, `PUT /api/sessions/security/:courseId`, `GET` and `POST /api/sessions/:id/second-check`; the current QR answer now includes `seconds`; a scan may send two codes joined with `~`.
   - Passkeys: run `npm install`, `npm run db:migrate` and `npm run db:generate`. New packages: `@simplewebauthn/server` and `@simplewebauthn/browser`. New endpoints `POST /api/attendance/passkey/start`, `/register` and `/confirm`; a scan may send `verification`. `PUBLIC_URL` must be the address students open.
   - Headcount and pairs: run `npm run db:migrate` and `npm run db:generate`. New professor endpoints `GET` and `PUT /api/reports/sessions/:id/headcount`, and `GET /api/reports/courses/:id/scan-pairs`.
   - Name check and exit scan: run `npm run db:migrate` and `npm run db:generate`. New professor endpoints `POST /api/attendance/sessions/:id/spot-check` and `POST /api/attendance/records/:id/spot-check`; an exit scan answers with `checkOut: true` and `leftAt`.
   - Locations and groups: run `npm run db:migrate` and `npm run db:generate`. New admin endpoints `/api/admin/locations` (`GET`, `POST`, `PUT /:id`, `DELETE /:id`); a room takes `locationId` instead of `building` and GPS fields; a session has `location` and `groups`, and its `room` is only `{ id, name }`.
   - Part A: new admin endpoints `/api/admin/departments`, `/years`, `/directions` and `/groups` (`POST`, `PUT /:id`, `DELETE /:id`; `GET` for departments and groups). Courses take `groupIds` and `withExercises`, users `homeGroupId` and `departmentId`.
   - Part B: `POST /api/sessions`, and `POST` and `PUT /api/sessions/timetable`, take `groupIds`. When the same lesson exists, `POST` answers with that one after adding the groups. `GET /api/reports/courses/:id` has only the professor's own groups in `students` (each with `group` and `visits`), and new `groups` and `guests`; `GET /api/justifications` has only the students of the professor's groups, with `student.homeGroup`.
5. The seed also creates a closed session two days ago where `dev-student` and `dev-student-2` were absent, so justifications can be tried at once, and five weeks of closed sessions before it, so the reports have trends. Both students start with 2 of 3 allowed absences: closing today's session without them scanning sends a limit warning.
6. For groups the seed adds `dev-professor-2`, `dev-g1a`, `dev-g6a`, `dev-g2a` and `dev-gfe` (`@attendly.test`), DSS301 shared by four groups and two professors, JAVA301 with its exercises JAVA301U, a lesson for G1a and G2a together, and a visit: `dev-g1a` missed Tuesday last week and followed Thursday with G6a.
7. For the professor rules (run `npm run db:migrate` and `npm run db:generate` first) the seed adds `dev-assistant`, who holds JAVA301U; `dev-g2a`, banned by `dev-professor-2` in DSS301; `dev-g1a`, behind on payment; next Monday's DEV101 lesson moved to Tuesday 14:00 in B2; and no absence limit for `dev-professor-2` in DSS301. The lessons get their sessions from the seed, from tomorrow to the end of the semester; it makes the future ones again each time and removes other moves of the test lessons. Today there is also DSS301 with `dev-professor` in D103, where `dev-g2a` may scan, and JAVA301U with the assistant.
8. Hosted demo: the backend container now runs in Kosovo's time (`TZ` in `docker-compose.yml`). Before, lessons generated in Docker started an hour late; the seed corrects the test lessons. On a public `PUBLIC_URL` the seed takes the passwords from `SEED_PASSWORDS`, refuses the README password and keeps the admin's 2FA (`docs/hosting.md`).

## Known limitations

- Pending Microsoft/Google logins are kept in the server's memory, so this assumes **one backend instance**.
- If `QR_SIGNING_SECRET` is empty, a new key is made at every start. That only means the projector shows a new code after a restart.
- Students can only scan with the camera: the box for typing the code was removed, because a code is easy to forward as text. When a camera does not work, the professor marks the student by hand.
- Two codes in a row stop a forwarded photo, **not a live video call**: a friend who streams the screen can still be scanned from elsewhere. Location and the second check make that harder.
- The second check is announced only on the professor's screen and the floating window; phones get no notification. If only slides are shown without the floating window, students will not see it.
- A scan made for the second check is never sent to review: one that would normally need it (for example a borderline location) still counts as confirmed.
- The "unusual scans" setting does not control the review queue: a risky scan goes to "Për shqyrtim" at every level, also on Relaxed.
- When a whole class logs in within a few seconds, the last ones wait up to about 15 s, and scans wait with them. Students should log in before the class; they stay logged in.
- Google and Microsoft logins still have a limit of 40 requests per address in 15 minutes, too low for a class that shares one address. Raise it before turning them on for everybody.
- An exit scan is never sent to review either, and a student who leaves early without scanning out only shows as "did not scan out".
- The name check picks only a few names; a friend who answers for somebody else is not noticed.
- Bluetooth between students has not been tried in the app with three phones (the team has two Android phones); the rules are covered by tests.
- 5-second codes may be hard for slow or old phones. The professor can choose 10 or 30 seconds.
- **GPS can be faked** with a location-spoofing app, and **the signing key can be cleared** (private window, cleared browser data); a second browser on the same phone has its own key. The anti-fraud checks raise the cost of cheating and leave a trace for the professor; they do not make cheating impossible.
- The location check only works for locations whose GPS position is set (Peja and Prizren have none yet). It covers the whole campus, so **a student elsewhere on the campus passes it**; the other checks have to catch that. Phone GPS indoors is often off by 20–50 m, so the radius must be realistic.
- The notice of a cancelled session goes to the students of its groups. Somebody without a home group who was enrolled by hand (repeating the course), or who planned to visit, gets none.
- One clash on one day refuses a whole weekly lesson or move. The admin has to cancel or move that one session first.
- A session whose time has passed cannot be moved, even if it was never opened: add a "Seancë e veçantë" instead.
- A lesson of an older semester that never got sessions has none until it is saved again, or the dates of its semester change.
- A group added to one session of a weekly lesson as a one-off, or an extension of a session before it opens, is lost when the lesson is changed or moved later. A change of the semester keeps them.
- A student who changes group in the middle of a week keeps an absence from the old group: a scan with the new one is their own session, not a visit.
- When a weekly lesson moves to another professor in the middle of the semester, the group's whole report and its waiting justifications move with it; the previous professor no longer sees them.
- A professor who only stands in for a colleague has the students of that session in the "Sipas seancave" sheet, but not in the report: they belong to the colleague.
- The live list names a visitor's usual professor by counting sessions, not by the weekly lesson, so after a change of professor it can differ from the reports for a while.
- A passkey proves **who unlocked the phone, not where they are**, and anyone who knows the phone's PIN can pass. Passkeys can also sync between a person's own devices.
- Passkeys belong to the site's address: changing it makes them all useless. They need HTTPS with a real name or localhost, so they do not work over `npm run dev:phone` (an IP address).
- A student who deletes the passkey from the phone needs "Rivendos pajisjen".
- A student who changes phone must ask the admin to reset the device before scanning again.
- Justification documents are stored in the database (max 5 MB each), which is simple and keeps access behind the API. Many large files would call for file storage instead.
- A student can send only one justification per absence; after a rejection they cannot send a second one.
- Only professors linked to the course (in the admin's course settings) see and decide its justifications.
- Trends and the university overview are computed on every request from the attendance records (nothing is cached). The overview reads one course after the other; for a very large university a summary table would be faster.
- The heatmap reads a session's start hour in the **server's time zone**, so the server must run in the university's time zone (Europe/Belgrade).
- A student at or over the limit gets a warning after each new absence, not only once. That is on purpose (each one matters), but it can mean several notifications in a busy week.
- The charts have no dark theme, like the rest of the app.
- A phone waiting for review stays registered until the professor decides, so reviews should be settled before the next session.
- The headcount says **how many** are missing, not who, and only when the professor counts correctly and does it.
- Pair detection needs at least five shared classes, and in a course where everybody scans at the same moment it finds nothing.
- The 30-day clean-up covers the scan log only: the audit log keeps the IP address of logins and staff actions, and database backups keep what they contain.
- Bluetooth shows that a phone was **near** the laptop, not in the room: it passes through floors. The phone reports the signal itself, so a modified app can invent it. The evidence is in memory, so a restart forgets it.
- The Android app and the phone's browser have different signing keys, so a student must keep to one of them (or have the device reset). Face, fingerprint or PIN works in the app only for builds whose certificate the site and the server list (`android-app/README.md`).
- The laptop helper is not signed (a certificate costs money), so Windows and the browser warn at the first download. It is Windows only.
- The laptop pairing is in memory too: after a server restart the professor pairs again. Whoever sees the pairing code first can use it, so it should not be on the projector ("Projektor" shows only the QR).
- Scan challenges are also kept in memory: a restart forgets the open ones, and the student scans again.
- The `EventHub` lives in the server's memory, so live events also assume **one backend instance** (several would need e.g. PostgreSQL LISTEN/NOTIFY or Redis).
- An open event stream stays open after the 15-minute login token expires; it is checked when it opens and when it reconnects.
- The first 2FA setup of an admin happens right after the password step, so whoever knows the admin's password **before** that first login could set it up. Admins should log in and set up 2FA as soon as their account is created.
- Without `MFA_ENCRYPTION_KEY` the 2FA secrets are encrypted with a key derived from `JWT_SECRET`; changing `JWT_SECRET` then requires resetting everyone's 2FA.
- The visitor's address is only as reliable as the proxy in front of nginx: port 8080 must stay open for the machine itself only (`127.0.0.1` in `docker-compose.yml`).
- The Content Security Policy allows inline styles, which the floating QR window needs. Inline scripts are not allowed.
