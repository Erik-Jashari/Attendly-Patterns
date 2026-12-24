-- Try scanning again: clears the two DEV101 test sessions (rooms A1 and B2) and the test students' phones and
-- passkeys, and gives both sessions two new hours from now. Passwords, 2FA, other sessions and the audit log stay.
-- Run (works while the site is public):
--   cat docker/reset-scans.sql | docker compose exec -T db psql -q -U attendly -d attendly
\set ON_ERROR_STOP on
BEGIN;
DELETE FROM "Justification" WHERE "sessionId" IN ('dev-session', 'dev-session-b2');
DELETE FROM "AttendanceRecord" WHERE "sessionId" IN ('dev-session', 'dev-session-b2');
DELETE FROM "ScanAttempt" WHERE "sessionId" IN ('dev-session', 'dev-session-b2');
DELETE FROM "SecondCheckConfirmation" WHERE "sessionId" IN ('dev-session', 'dev-session-b2');
DELETE FROM "Headcount" WHERE "sessionId" IN ('dev-session', 'dev-session-b2');
DELETE FROM "QrToken" WHERE "sessionId" IN ('dev-session', 'dev-session-b2');
DELETE FROM "Device" WHERE "studentId" IN ('dev-student', 'dev-student-2', 'dev-student-3');
DELETE FROM "Passkey" WHERE "studentId" IN ('dev-student', 'dev-student-2', 'dev-student-3');
-- the second session, if this database does not have it yet
INSERT INTO "ClassSession" (id, "courseId", "professorId", date, "startTime", "endTime", "roomId")
SELECT 'dev-session-b2', "courseId", "professorId", date, "startTime", "endTime", 'dev-room-b2'
FROM "ClassSession" WHERE id = 'dev-session'
ON CONFLICT (id) DO NOTHING;
UPDATE "ClassSession"
SET status = 'SCHEDULED', "openedAt" = NULL, "closedAt" = NULL, "cancelReason" = NULL,
    -- copied again from the course when the session opens
    security = NULL, "secondCheckAt" = NULL,
    "lateAfterMinutes" = (SELECT "lateAfterMinutes" FROM "Course" WHERE id = 'dev-course'),
    date = (now() AT TIME ZONE 'Europe/Belgrade')::date,
    "startTime" = now() AT TIME ZONE 'UTC',
    "endTime" = (now() AT TIME ZONE 'UTC') + interval '2 hours'
WHERE id IN ('dev-session', 'dev-session-b2');
COMMIT;
SELECT r.name AS room, s.status, s.date,
       to_char(s."endTime" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Belgrade', 'HH24:MI') AS ends_at,
       (SELECT count(*) FROM "Device") AS phones,
       (SELECT count(*) FROM "AttendanceRecord" WHERE "sessionId" = s.id) AS scans
FROM "ClassSession" s JOIN "Room" r ON r.id = s."roomId"
WHERE s.id IN ('dev-session', 'dev-session-b2') ORDER BY r.name;
