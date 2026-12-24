-- Locations with their rooms, departments with years, directions and groups, groups on courses,
-- lessons and sessions, visits to another group's session, and scan rules per professor and course.
-- Existing data is kept. A lesson or session without groups is for the whole course, as before.

-- All or nothing: Prisma does not run this file in one transaction by itself.
BEGIN;

-- CreateEnum
CREATE TYPE "EnrollmentSource" AS ENUM ('MANUAL', 'GROUP');

-- AlterEnum
ALTER TYPE "AttendanceStatus" ADD VALUE 'COVERED';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "departmentId" TEXT,
ADD COLUMN     "homeGroupId" TEXT;

-- AlterTable
ALTER TABLE "Enrollment" ADD COLUMN     "source" "EnrollmentSource" NOT NULL DEFAULT 'MANUAL';

-- AlterTable
ALTER TABLE "AttendanceRecord" ADD COLUMN     "coveredById" TEXT,
ADD COLUMN     "homeGroupId" TEXT;

-- CreateTable
CREATE TABLE "Location" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "groupPrefix" TEXT NOT NULL DEFAULT '',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "radiusMeters" INTEGER NOT NULL DEFAULT 60,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Department" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyYear" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,

    CONSTRAINT "StudyYear_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Direction" (
    "id" TEXT NOT NULL,
    "studyYearId" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Direction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyGroup" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "studyYearId" TEXT NOT NULL,
    "directionId" TEXT,

    CONSTRAINT "StudyGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourseGroup" (
    "courseId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,

    CONSTRAINT "CourseGroup_pkey" PRIMARY KEY ("courseId","groupId")
);

-- CreateTable
CREATE TABLE "TimetableSlotGroup" (
    "slotId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,

    CONSTRAINT "TimetableSlotGroup_pkey" PRIMARY KEY ("slotId","groupId")
);

-- CreateTable
CREATE TABLE "SessionGroup" (
    "sessionId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,

    CONSTRAINT "SessionGroup_pkey" PRIMARY KEY ("sessionId","groupId")
);

-- Rooms move into locations -------------------------------------------------------------------
ALTER TABLE "Room" ADD COLUMN "locationId" TEXT;

-- The location each room goes to: its building (ignoring case and spaces around it). A room without
-- a building but with a GPS point gets a location of its own, so its scans are still checked against
-- the same circle. The rest share one location without a point: they were not checked before either.
CREATE TEMPORARY TABLE "_RoomPlace" AS
SELECT "id" AS "roomId",
       CASE WHEN TRIM(COALESCE("building", '')) <> '' THEN 'b:' || LOWER(TRIM("building"))
            WHEN "latitude" IS NOT NULL AND "longitude" IS NOT NULL THEN 'r:' || "id"
            ELSE 'none' END AS "key",
       CASE WHEN TRIM(COALESCE("building", '')) <> '' THEN TRIM("building")
            WHEN "latitude" IS NOT NULL AND "longitude" IS NOT NULL THEN 'Pa lokacion: salla ' || "name"
            ELSE 'Pa lokacion' END AS "name"
FROM "Room";

-- The point is the middle of its rooms' points; the radius reaches the far edge of every room's circle.
WITH centre AS (
  SELECT p."key", MIN(p."name") AS "name", AVG(r."latitude") AS lat, AVG(r."longitude") AS lng
  FROM "_RoomPlace" p JOIN "Room" r ON r."id" = p."roomId"
  GROUP BY p."key"
)
INSERT INTO "Location" ("id", "name", "latitude", "longitude", "radiusMeters")
SELECT gen_random_uuid()::text, c."name", c.lat, c.lng,
       COALESCE(CEIL(ROUND(MAX(r."radiusMeters" + 111195 * SQRT(
         POWER(r."latitude" - c.lat, 2) + POWER((r."longitude" - c.lng) * COS(RADIANS(c.lat)), 2)
       ))::numeric, 3)), 60)::int
FROM centre c
JOIN "_RoomPlace" p ON p."key" = c."key"
JOIN "Room" r ON r."id" = p."roomId"
GROUP BY c."key", c."name", c.lat, c.lng;

UPDATE "Room" r SET "locationId" = l."id"
FROM "_RoomPlace" p
JOIN (SELECT "key", MIN("name") AS "name" FROM "_RoomPlace" GROUP BY "key") k ON k."key" = p."key"
JOIN "Location" l ON l."name" = k."name"
WHERE p."roomId" = r."id";

ALTER TABLE "Room" ALTER COLUMN "locationId" SET NOT NULL,
DROP COLUMN "building",
DROP COLUMN "latitude",
DROP COLUMN "longitude",
DROP COLUMN "radiusMeters";
DROP INDEX "Room_name_key";
DROP TABLE "_RoomPlace";

-- Departments from the professors' text. A student's program that names one of them gives its year.
-- The old texts stay on the user, also where nothing matches.
INSERT INTO "Department" ("id", "name")
SELECT gen_random_uuid()::text, MIN(TRIM("department")) FROM "User"
WHERE TRIM("department") <> '' GROUP BY LOWER(TRIM("department"));

UPDATE "User" u SET "departmentId" = d."id" FROM "Department" d
WHERE LOWER(TRIM(u."department")) = LOWER(d."name");

INSERT INTO "StudyYear" ("id", "departmentId", "number")
SELECT gen_random_uuid()::text, d."id", u."yearOfStudy"
FROM "User" u JOIN "Department" d ON LOWER(TRIM(u."program")) = LOWER(d."name")
WHERE u."yearOfStudy" IS NOT NULL GROUP BY d."id", u."yearOfStudy";

-- Scan rules per professor: everyone who teaches the course, or held a session of it, starts with
-- the rules it has now. Only a course that nobody ever taught loses its row (= the default level).
ALTER TABLE "CourseSecurity" DROP CONSTRAINT "CourseSecurity_pkey",
ADD COLUMN "professorId" TEXT;

INSERT INTO "CourseSecurity" ("courseId", "professorId", "level", "overrides", "updatedAt")
SELECT s."courseId", t."professorId", s."level", s."overrides", s."updatedAt"
FROM "CourseSecurity" s
JOIN (
  SELECT "A" AS "courseId", "B" AS "professorId" FROM "_CourseProfessors"
  UNION
  SELECT "courseId", "professorId" FROM "ClassSession"
) t ON t."courseId" = s."courseId";

DELETE FROM "CourseSecurity" WHERE "professorId" IS NULL;

ALTER TABLE "CourseSecurity" ALTER COLUMN "professorId" SET NOT NULL,
ADD CONSTRAINT "CourseSecurity_pkey" PRIMARY KEY ("courseId", "professorId");

-- CreateIndex
CREATE UNIQUE INDEX "Location_name_key" ON "Location"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Department_name_key" ON "Department"("name");

-- CreateIndex
CREATE UNIQUE INDEX "StudyYear_departmentId_number_key" ON "StudyYear"("departmentId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Direction_studyYearId_name_key" ON "Direction"("studyYearId", "name");

-- CreateIndex
CREATE INDEX "StudyGroup_studyYearId_idx" ON "StudyGroup"("studyYearId");

-- CreateIndex
CREATE INDEX "StudyGroup_directionId_idx" ON "StudyGroup"("directionId");

-- CreateIndex
CREATE UNIQUE INDEX "StudyGroup_locationId_studyYearId_name_key" ON "StudyGroup"("locationId", "studyYearId", "name");

-- CreateIndex
CREATE INDEX "CourseGroup_groupId_idx" ON "CourseGroup"("groupId");

-- CreateIndex
CREATE INDEX "TimetableSlotGroup_groupId_idx" ON "TimetableSlotGroup"("groupId");

-- CreateIndex
CREATE INDEX "SessionGroup_groupId_idx" ON "SessionGroup"("groupId");

-- CreateIndex
CREATE INDEX "User_homeGroupId_idx" ON "User"("homeGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "Room_locationId_name_key" ON "Room"("locationId", "name");

-- CreateIndex
CREATE INDEX "CourseSecurity_professorId_idx" ON "CourseSecurity"("professorId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_coveredById_key" ON "AttendanceRecord"("coveredById");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_homeGroupId_fkey" FOREIGN KEY ("homeGroupId") REFERENCES "StudyGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Room" ADD CONSTRAINT "Room_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyYear" ADD CONSTRAINT "StudyYear_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Direction" ADD CONSTRAINT "Direction_studyYearId_fkey" FOREIGN KEY ("studyYearId") REFERENCES "StudyYear"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyGroup" ADD CONSTRAINT "StudyGroup_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyGroup" ADD CONSTRAINT "StudyGroup_studyYearId_fkey" FOREIGN KEY ("studyYearId") REFERENCES "StudyYear"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyGroup" ADD CONSTRAINT "StudyGroup_directionId_fkey" FOREIGN KEY ("directionId") REFERENCES "Direction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseGroup" ADD CONSTRAINT "CourseGroup_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseGroup" ADD CONSTRAINT "CourseGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "StudyGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableSlotGroup" ADD CONSTRAINT "TimetableSlotGroup_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "TimetableSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableSlotGroup" ADD CONSTRAINT "TimetableSlotGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "StudyGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionGroup" ADD CONSTRAINT "SessionGroup_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionGroup" ADD CONSTRAINT "SessionGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "StudyGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseSecurity" ADD CONSTRAINT "CourseSecurity_professorId_fkey" FOREIGN KEY ("professorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_homeGroupId_fkey" FOREIGN KEY ("homeGroupId") REFERENCES "StudyGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_coveredById_fkey" FOREIGN KEY ("coveredById") REFERENCES "AttendanceRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
