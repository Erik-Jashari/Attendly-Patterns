# Attendly

QR attendance system for UBT, a university project by four people. Express + Prisma + PostgreSQL backend, React + Vite frontend, plain JavaScript (ES modules, JSDoc types), npm workspaces: `packages/backend`, `packages/frontend`, `packages/shared`.

Read when relevant: `README.md` (setup, who owns which module), `CHANGES.md` (features, patterns, known limits), `docs/plan.md` (anti-cheat plan and who builds what), `docs/attendance-anti-cheat.md` (how scanning works now).

## Rules

- **Ask before changing `packages/backend/prisma/schema.prisma` or `packages/backend/src/app.js`.** All four share them. Show the exact diff first.
- **Stay in the module you were asked to work on.** Owners: sessions Erik, attendance Albion, reports Amir, justifications Ermir. Say so when a change reaches into another module or a shared folder.
- **Layers:** `presentation → business → data`. Only `data/` uses Prisma, only `presentation/` uses Express. Modules call each other only through business services. ESLint enforces this.
- **Extend the existing patterns** instead of adding conditions: a new scan check is a new `ScanRule`, a new export format a new `ReportExporter`. The list is in `CHANGES.md`.
- One feature at a time, with tests. Commit or push only when asked. Never commit `.env`.

## Commands (from the root)

```bash
npm install && npm run db:generate   # first time; without it every backend test fails
npm run db:migrate                   # apply migrations (needs packages/backend/.env)
npm run db:seed                      # test accounts; resets the test students' scans and phones
npm run dev:backend                  # http://localhost:3000
npm run dev:frontend                 # http://localhost:5173
npm run dev:phone                    # https on the local network, for the camera on a phone
npm run lint                         # includes the layer rules
npm test -w @attendly/backend
npm test -w @attendly/frontend
npm run build -w @attendly/frontend
node --test packages/backend/tests/attendance.test.js   # one file
```

Before calling work done, run lint, both test suites and the frontend build: CI runs the same.

## Conventions

- Code, comments and docs are in English; everything a user sees is in Albanian.
- Constants and texts used by both sides go in `packages/shared/src`.
- Errors in `business/` are `DomainError`s, never HTTP errors. A refused scan is a `ScanRejectedError` with a `reason`.
- A new route needs an entry in `packages/backend/openapi.yaml` (a test checks it).
- Backend tests use `node:test` with in-memory fakes, no database. The fakes return the stored object itself, so read old values before an update.
- A schema change needs a migration in `prisma/migrations` that keeps existing data.
- Update `CHANGES.md` when behaviour changes, and the class table in `README.md` for new classes.

## Easy to get wrong

- **Rule order in `app.js` matters.** `SignatureRule` must run before `DeviceBindingRule`, which trusts the key it is given. `DeviceBindingRule` stays last, because it registers phones.
- `scanPayload()` in `packages/shared` is what the phone signs. Changing it breaks scans from pages that are still open or cached.
- Risk points never refuse a scan, and students must not see the points or reasons.
- Challenges, live events and rate limits are in memory: one backend instance.
- Camera, location and signing work only on HTTPS or localhost.
- Both the website and a possible later app may be used for scanning, so do not assume an app exists.
