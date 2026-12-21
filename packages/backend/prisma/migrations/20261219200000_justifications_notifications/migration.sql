-- AlterTable: the new columns are filled from each justification's attendance record and its
-- session (existing rows are kept), then made required.
ALTER TABLE "Justification" ADD COLUMN     "courseId" TEXT,
ADD COLUMN     "reviewComment" TEXT,
ADD COLUMN     "sessionId" TEXT,
ADD COLUMN     "studentId" TEXT;

UPDATE "Justification" AS j
SET "studentId" = r."studentId", "sessionId" = r."sessionId", "courseId" = s."courseId"
FROM "AttendanceRecord" AS r
JOIN "ClassSession" AS s ON s."id" = r."sessionId"
WHERE r."id" = j."recordId";

ALTER TABLE "Justification" ALTER COLUMN "courseId" SET NOT NULL,
ALTER COLUMN "sessionId" SET NOT NULL,
ALTER COLUMN "studentId" SET NOT NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailNotifications" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");

-- CreateIndex
CREATE INDEX "Justification_courseId_status_idx" ON "Justification"("courseId", "status");

-- CreateIndex
CREATE INDEX "Justification_studentId_idx" ON "Justification"("studentId");

-- AddForeignKey
ALTER TABLE "Justification" ADD CONSTRAINT "Justification_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Justification" ADD CONSTRAINT "Justification_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

