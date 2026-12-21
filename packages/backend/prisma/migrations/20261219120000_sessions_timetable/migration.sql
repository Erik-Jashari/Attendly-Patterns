-- sessions module v2: weekly timetable, rooms as a relation, cancel/extend, open/close times.
-- Hand-written so existing sessions keep their room: every room name used by a session
-- becomes a Room row (if it does not exist yet), and the session points to it.

-- AlterEnum
ALTER TYPE "SessionStatus" ADD VALUE 'CANCELLED';

-- CreateTable
CREATE TABLE "TimetableSlot" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "professorId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "semesterId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimetableSlot_pkey" PRIMARY KEY ("id")
);

-- New columns (roomId nullable until it is filled in)
ALTER TABLE "ClassSession"
ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "lateAfterMinutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "openedAt" TIMESTAMP(3),
ADD COLUMN     "roomId" TEXT,
ADD COLUMN     "timetableSlotId" TEXT;

-- Room names used by sessions that have no Room yet
INSERT INTO "Room" ("id", "name", "radiusMeters", "createdAt")
SELECT gen_random_uuid()::text, s."room", 50, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "room" FROM "ClassSession") s
WHERE NOT EXISTS (SELECT 1 FROM "Room" r WHERE r."name" = s."room");

UPDATE "ClassSession" cs SET "roomId" = r."id" FROM "Room" r WHERE r."name" = cs."room";

-- Existing sessions take the late tolerance of their course
UPDATE "ClassSession" cs SET "lateAfterMinutes" = c."lateAfterMinutes" FROM "Course" c WHERE c."id" = cs."courseId";

ALTER TABLE "ClassSession" ALTER COLUMN "roomId" SET NOT NULL;
ALTER TABLE "ClassSession" DROP COLUMN "room";

-- CreateIndex
CREATE INDEX "TimetableSlot_semesterId_idx" ON "TimetableSlot"("semesterId");

-- CreateIndex
CREATE INDEX "TimetableSlot_courseId_idx" ON "TimetableSlot"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassSession_timetableSlotId_date_key" ON "ClassSession"("timetableSlotId", "date");

-- AddForeignKey
ALTER TABLE "TimetableSlot" ADD CONSTRAINT "TimetableSlot_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableSlot" ADD CONSTRAINT "TimetableSlot_professorId_fkey" FOREIGN KEY ("professorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableSlot" ADD CONSTRAINT "TimetableSlot_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableSlot" ADD CONSTRAINT "TimetableSlot_semesterId_fkey" FOREIGN KEY ("semesterId") REFERENCES "Semester"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_timetableSlotId_fkey" FOREIGN KEY ("timetableSlotId") REFERENCES "TimetableSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
