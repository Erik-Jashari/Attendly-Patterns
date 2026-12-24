-- Try scanning again: clears today's five test sessions and the test students' phones and passkeys, and gives the
-- sessions two new hours from now. Passwords, 2FA, bans, other sessions and the audit log stay.
-- Run (works while the site is public):
--   cat docker/reset-scans.sql | docker compose exec -T db psql -q -U attendly -d attendly
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE today_sessions ON COMMIT PRESERVE ROWS AS
SELECT unnest(ARRAY['dev-session', 'dev-session-b2', 'dev-dss-today', 'dev-dss-today-2', 'dev-java-ex-today']) AS id;
-- a visit that is deleted below no longer covers the session the student missed
UPDATE "AttendanceRecord" SET status = 'ABSENT', "coveredById" = NULL
WHERE "coveredById" IN (SELECT id FROM "AttendanceRecord" WHERE "sessionId" IN (SELECT id FROM today_sessions));
DELETE FROM "Justification" WHERE "sessionId" IN (SELECT id FROM today_sessions);
DELETE FROM "AttendanceRecord" WHERE "sessionId" IN (SELECT id FROM today_sessions);
DELETE FROM "ScanAttempt" WHERE "sessionId" IN (SELECT id FROM today_sessions);
DELETE FROM "SecondCheckConfirmation" WHERE "sessionId" IN (SELECT id FROM today_sessions);
DELETE FROM "Headcount" WHERE "sessionId" IN (SELECT id FROM today_sessions);
DELETE FROM "QrToken" WHERE "sessionId" IN (SELECT id FROM today_sessions);
DELETE FROM "Device" WHERE "studentId" LIKE 'dev-%';
DELETE FROM "Passkey" WHERE "studentId" LIKE 'dev-%';
-- the second session, if this database does not have it yet
INSERT INTO "ClassSession" (id, "courseId", "professorId", date, "startTime", "endTime", "roomId")
SELECT 'dev-session-b2', "courseId", "professorId", date, "startTime", "endTime", 'dev-room-b2'
FROM "ClassSession" WHERE id = 'dev-session'
ON CONFLICT (id) DO NOTHING;
UPDATE "ClassSession"
SET status = 'SCHEDULED', "openedAt" = NULL, "closedAt" = NULL, "cancelReason" = NULL,
    -- copied again from the course when the session opens
    security = NULL, "secondCheckAt" = NULL,
    "lateAfterMinutes" = (SELECT c."lateAfterMinutes" FROM "Course" c WHERE c.id = "courseId"),
    date = (now() AT TIME ZONE 'Europe/Belgrade')::date,
    "startTime" = now() AT TIME ZONE 'UTC',
    "endTime" = (now() AT TIME ZONE 'UTC') + interval '2 hours'
WHERE id IN (SELECT id FROM today_sessions);
COMMIT;
SELECT c.code AS course, r.name AS room, s.status, s.date,
       to_char(s."endTime" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Belgrade', 'HH24:MI') AS ends_at,
       (SELECT count(*) FROM "Device") AS phones,
       (SELECT count(*) FROM "AttendanceRecord" WHERE "sessionId" = s.id) AS scans
FROM "ClassSession" s JOIN "Room" r ON r.id = s."roomId" JOIN "Course" c ON c.id = s."courseId"
WHERE s.id IN (SELECT id FROM today_sessions) ORDER BY c.code, r.name;
