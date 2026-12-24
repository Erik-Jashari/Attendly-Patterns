-- Assistants, bans, the payment mark, teaching weeks, moved lessons and absence limits per professor.
-- Existing data is kept.

-- All or nothing: Prisma does not run this file in one transaction by itself.
BEGIN;

-- CreateEnum
CREATE TYPE "StaffType" AS ENUM ('PROFESSOR', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "AbsenceLimitType" AS ENUM ('COURSE', 'OWN', 'NONE');

-- DropIndex
DROP INDEX "ClassSession_timetableSlotId_date_key";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "paymentOverdue" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "staffType" "StaffType" NOT NULL DEFAULT 'PROFESSOR';

-- AlterTable
ALTER TABLE "Semester" ADD COLUMN     "teachingWeeks" INTEGER NOT NULL DEFAULT 12;

-- AlterTable
ALTER TABLE "Enrollment" ADD COLUMN     "overLimitNotifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ClassSession" ADD COLUMN     "moveId" TEXT,
ADD COLUMN     "originalDate" DATE;

-- AlterTable
ALTER TABLE "CourseSecurity" ADD COLUMN     "absenceLimit" "AbsenceLimitType" NOT NULL DEFAULT 'COURSE',
ADD COLUMN     "ownMaxAbsences" INTEGER;

-- A session made from the timetable was never moved until now: its normal day is its date.
UPDATE "ClassSession" SET "originalDate" = "date" WHERE "timetableSlotId" IS NOT NULL;

-- Existing semesters keep their full length instead of being cut to 12 weeks.
UPDATE "Semester" SET "teachingWeeks" = GREATEST(1, CEIL(("endDate" - "startDate" + 1) / 7.0)::int);

-- CreateTable
CREATE TABLE "TimetableMove" (
    "id" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "firstWeek" DATE NOT NULL,
    "lastWeek" DATE,
    "weekday" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimetableMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourseBan" (
    "courseId" TEXT NOT NULL,
    "professorId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourseBan_pkey" PRIMARY KEY ("courseId","professorId","studentId")
);

-- CreateIndex
CREATE INDEX "TimetableMove_slotId_idx" ON "TimetableMove"("slotId");

-- CreateIndex
CREATE INDEX "CourseBan_studentId_idx" ON "CourseBan"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassSession_timetableSlotId_originalDate_key" ON "ClassSession"("timetableSlotId", "originalDate");

-- AddForeignKey
ALTER TABLE "TimetableMove" ADD CONSTRAINT "TimetableMove_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "TimetableSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableMove" ADD CONSTRAINT "TimetableMove_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassSession" ADD CONSTRAINT "ClassSession_moveId_fkey" FOREIGN KEY ("moveId") REFERENCES "TimetableMove"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseBan" ADD CONSTRAINT "CourseBan_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseBan" ADD CONSTRAINT "CourseBan_professorId_fkey" FOREIGN KEY ("professorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseBan" ADD CONSTRAINT "CourseBan_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


COMMIT;
