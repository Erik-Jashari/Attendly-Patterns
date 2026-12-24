# Attendly

A QR-based attendance system for UBT. Professors open a class session that shows a rotating, signed QR code. Active, enrolled students log in and scan it to be marked present. Absences can be justified, professors see live attendance and trends, and the administration runs users, courses, rooms, semesters and the timetable.

**Stack:** PERN (PostgreSQL · Express · React · Node.js), plain JavaScript · Prisma · Vite
**Architecture:** layered (presentation → business → data), enforced by `eslint-plugin-boundaries`
**What changed in v2:** see [CHANGES.md](CHANGES.md).

## Tabela e përgjegjësive / Responsibility table

| Anëtari / Member | Moduli / Module | Paketat / Packages | Klasat / Classes |
|---|---|---|---|
| Eriki | Sessions | `presentation/sessions`, `business/sessions`, `data/sessions`, `frontend/src/modules/sessions` | `SessionsRoutes`, `SessionsController`, `SessionEventStream`, `ISessionsService`, `SessionsService`, `ClassSession`, `SessionState` (`ScheduledState`, `OpenState`, `ClosedState`, `CancelledState`), `SessionStatus`, `QrToken`, `QrTokenFactory`, `TimetableSessionFactory`, `TimetableUpdater`, `LessonClashRules`, `CourseTeaching`, `SecurityPolicyFactory`, `SessionScheduler`, `SessionClosedListener`, `SessionCancelledListener`, `LessonMovedListener`, `InvalidTokenError`, `SessionsRepository`, `ProfessorSessionPage`, `AdminTimetablePage`, `LessonFields`, `MoveLessonForm`, `SecuritySettingsPage`, `SecondCheckPanel`, `ScanCodeCollector` |
| Albioni | Attendance | `presentation/attendance`, `business/attendance`, `data/attendance`, `frontend/src/modules/attendance` | `AttendanceRoutes`, `AttendanceController`, `IAttendanceService`, `AttendanceService`, `ScanValidator`, `ScanRule` (`ActiveStudentRule`, `EnrollmentRule`, `BanRule`, `DuplicateScanRule`, `SignatureRule`, `ChallengeRule`, `EarlierAttemptsRule`, `GeofenceRule`, `UserVerificationRule`, `DeviceBindingRule`), `PasskeyService`, `PasskeyController`, `ProximityService`, `ProximityEvidence`, `PeerCodeStore`, `ClassmateLinks`, `RoomCodeStore`, `ProximityController`, `ProximityRoutes`, `HelperPairingStore`, `LaptopHelperService`, `LaptopHelperController`, `LaptopHelperRoutes`, `SpotCheckService`, `SpotCheckPicker`, `SpotCheckController`, `SpotCheckRoutes`, `BanService`, `BanController`, `BanRoutes`, `BanRepository`, `VisitService`, `SameWeekVisitPolicy`, `ScanKey`, `ScanChallengeStore`, `ScanLocationCleaner`, `RiskSignal`, `RiskScore`, `ScanContext`, `ScanRejectedError`, `AbsencesRecordedListener`, `AttendanceRepository`, `ScanPage`, `LiveAttendanceList`, `ReviewPanel`, `FlaggedAttemptsPanel`, `LaptopHelperPanel`, `CheckOutPanel`, `SpotCheckPanel`, `BanControl`, `PaymentWarning`; `laptop-helper/` (Windows program, C#); `android-app/` (`RoomListenerPlugin`) |
| Amiri | Reports | `presentation/reports`, `business/reports`, `data/reports`, `frontend/src/modules/reports` | `ReportsRoutes`, `ReportsController`, `IReportsService`, `ReportsService`, `AttendanceCalculator`, `ReportExporter` (`CsvReportExporter`, `PdfReportExporter`, `XlsxReportExporter`), `AttendanceReport`, `ProfessorScope`, `StudentSummary`, `CourseAttendance`, `CourseTrends`, `CourseOverview`, `ExportFile`, `LimitStatus`, `AbsenceLimitWarner`, `PairDetector`, `HeadcountService`, `HeadcountController`, `HeadcountRepository`, `ReportsRepository`, `ReportsPage`, `CourseReportPanel`, `CourseInsights`, `TrendsChart`, `AttendanceHeatmap`, `AtRiskTable`, `MyAttendancePage`, `UniversityOverviewPage`, `CourseRateBar`, `HeadcountPanel`, `ScanPairsTable` |
| Ermiri | Justifications | `presentation/justifications`, `business/justifications`, `data/justifications`, `frontend/src/modules/justifications` | `JustificationsRoutes`, `JustificationsController`, `IJustificationsService`, `JustificationsService`, `Justification`, `JustificationState` (`PendingState`, `ApprovedState`, `RejectedState`), `JustificationDocument`, `JustificationObserver`, `NotificationObserver`, `JustificationsRepository`, `MyJustificationsPage`, `JustificationsInboxPage` |
| Të gjithë / All | Shared work (not modules) | `*/auth`, `*/admin`, `*/audit`, `*/notifications`, `common/`, `prisma/`, `packages/shared`, `frontend/src/common`, Docker, CI | Auth: `AuthService`, `TokenService`, `PasswordPolicy`, `ExternalLoginService`, `IdentityProvider` (`MicrosoftIdentityProvider`, `GoogleIdentityProvider`), `MfaService`, `TotpService`, `UserRepository`. Admin: `UserAdminService`, `CourseAdminService`, `CampusAdminService`, `StructureAdminService`, `GroupEnrollmentService`, `AdminAuditService`, `StudentCsvImporter`, `AdminStructureRepository`, `AdminStructureController`, `AdminLocationsPage`, `AdminDepartmentsPage`, `AdminGroupsPage`, `GroupPicker`, `PaymentMarksPanel`, `StudentBans`. Audit: `AuditService`. Notifications: `NotificationService`, `EmailSender` (`SmtpEmailSender`, `ConsoleEmailSender`). Common: `Database`, `DomainError`, `HttpError`, `AuthGuard`, `EventHub` |

Backend paths are relative to `packages/backend/src/`. The full list of patterns and where they are used is in [CHANGES.md](CHANGES.md#design-patterns).

## Getting started

Requirements: Node.js 22.12+ (24 recommended) and PostgreSQL 15+.

```bash
npm install                       # installs all workspaces from the root (one lockfile)
cp packages/backend/.env.example packages/backend/.env   # then set DATABASE_URL and JWT_SECRET
npm run db:migrate                # apply the Prisma migrations
npm run db:generate               # generate the Prisma client (after install / schema changes)
npm run db:seed                   # test accounts, a course, rooms, a timetable and a session today
npm run dev:backend               # http://localhost:3000/api/health
npm run dev:frontend              # http://localhost:5173
npm run dev:phone                 # instead of dev:frontend, to test the camera on a phone (same Wi-Fi, use the https Network URL)
npm run lint                      # also checks the layered architecture rules
npm test -w @attendly/backend     # backend tests (no database needed)
```

API documentation: **http://localhost:3000/api/docs** (or `/api/docs` through the frontend).

### With Docker

```bash
docker compose up --build                     # PostgreSQL + backend + frontend (nginx) on http://localhost:8080
docker compose exec backend npm run db:seed   # optional: the test accounts below
```

No setup is needed: the secret keys are made at the first start and kept in a Docker volume. To use your own, set `JWT_SECRET` and `QR_SIGNING_SECRET` in the environment (or a root `.env`); the example values from this repository are refused.

### Test accounts

After `npm run db:seed`, password `attendly123`:

| Account | Role | Note |
|---|---|---|
| `dev-admin@attendly.test` | Admin | Must set up two-factor login at the first login: have an authenticator app ready (Google/Microsoft Authenticator) |
| `dev-professor@attendly.test` | Professor | Teaches DEV101; today's session starts when the seed runs |
| `dev-student@attendly.test`, `dev-student-2@attendly.test`, `dev-student-3@attendly.test` | Students | Enrolled in DEV101; the first two start near the absence limit |

If no admin can log in any more (lost phone): `npm run mfa:reset -w @attendly/backend -- <email>`.

### Settings (`packages/backend/.env`)

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection |
| `JWT_SECRET` | yes | Signs login tokens (long random text) |
| `PORT` | no | Default 3000 |
| `PUBLIC_URL` | no | The address users open (email links, SSO redirects). Default `http://localhost:5173` |
| `QR_SIGNING_SECRET` | no | Signs the QR codes; random per start when empty |
| `SECRETS_DIR` | no | Folder where missing secrets are made and kept (set by Docker) |
| `MFA_REQUIRED_ROLES` | no | Roles that must use 2FA. Default `ADMIN`; empty = nobody |
| `MFA_ENCRYPTION_KEY` | no | Encrypts the 2FA secrets; derived from `JWT_SECRET` when empty |
| `TRUST_PROXY` | no | Proxies whose client IP is trusted. Default `loopback`; `uniquelocal` in Docker |
| `SMTP_*` | no | Real email; without `SMTP_HOST` emails are printed to the console |
| `MICROSOFT_*`, `GOOGLE_*` | no | "Sign in with Microsoft / Google"; without keys the buttons are hidden |

See `.env.example` for every option with explanations.

## Architecture rules

The backend enforces the layered architecture with ESLint (`eslint-plugin-boundaries`, see `packages/backend/eslint.config.js`):

- `presentation → business → data`: a layer may only import the layer directly below it.
- Only `data/` may use Prisma, and only `presentation/` may use Express.
- Modules call each other only through the other module's **business service**, never through its repository.
- `common/` (database, config, errors, HTTP helpers, auth guard, live events) may not import any module.

If you break a rule, `npm run lint` fails and tells you which rule. CI (`.github/workflows/ci.yml`) runs lint, the tests and the frontend build on every push and pull request.

Protect a route with `AuthGuard.requireRole(role)` and read the user with `AuthGuard.currentUser(req)`. In the frontend, call the API with `apiFetch` from `common/auth.js`.
