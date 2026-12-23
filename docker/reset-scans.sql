-- Try scanning again: clears today's DEV101 test session and the test students' phones and passkeys, and gives
-- the session two new hours from now. Passwords, 2FA, other sessions and the audit log stay.
-- Run (works while the site is public):
--   cat docker/reset-scans.sql | docker compose exec -T db psql -q -U attendly -d attendly
\set ON_ERROR_STOP on
BEGIN;
DELETE FROM "Justification" WHERE "sessionId" = 'dev-session';
DELETE FROM "AttendanceRecord" WHERE "sessionId" = 'dev-session';
DELETE FROM "ScanAttempt" WHERE "sessionId" = 'dev-session';
DELETE FROM "SecondCheckConfirmation" WHERE "sessionId" = 'dev-session';
DELETE FROM "QrToken" WHERE "sessionId" = 'dev-session';
DELETE FROM "Device" WHERE "studentId" IN ('dev-student', 'dev-student-2', 'dev-student-3');
DELETE FROM "Passkey" WHERE "studentId" IN ('dev-student', 'dev-student-2', 'dev-student-3');
UPDATE "ClassSession"
SET status = 'SCHEDULED', "openedAt" = NULL, "closedAt" = NULL, "cancelReason" = NULL,
    -- copied again from the course when the session opens
    security = NULL, "secondCheckAt" = NULL,
    "lateAfterMinutes" = (SELECT "lateAfterMinutes" FROM "Course" WHERE id = 'dev-course'),
    date = (now() AT TIME ZONE 'Europe/Belgrade')::date,
    "startTime" = now() AT TIME ZONE 'UTC',
    "endTime" = (now() AT TIME ZONE 'UTC') + interval '2 hours'
WHERE id = 'dev-session';
COMMIT;
SELECT status, date, to_char("endTime" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Belgrade', 'HH24:MI') AS ends_at,
       (SELECT count(*) FROM "Device") AS phones,
       (SELECT count(*) FROM "AttendanceRecord" WHERE "sessionId" = 'dev-session') AS scans
FROM "ClassSession" WHERE id = 'dev-session';
