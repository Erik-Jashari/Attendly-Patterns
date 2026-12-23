-- sessions module: security levels and the surprise second check. Only adds: no data is changed.

-- CreateEnum
CREATE TYPE "SecurityLevel" AS ENUM ('RELAXED', 'STANDARD', 'STRICT');

-- AlterTable
ALTER TABLE "ClassSession" ADD COLUMN     "secondCheckAt" TIMESTAMP(3),
ADD COLUMN     "security" JSONB;

-- CreateTable
CREATE TABLE "CourseSecurity" (
    "courseId" TEXT NOT NULL,
    "level" "SecurityLevel" NOT NULL DEFAULT 'STANDARD',
    "overrides" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CourseSecurity_pkey" PRIMARY KEY ("courseId")
);

-- CreateTable
CREATE TABLE "SecondCheckConfirmation" (
    "sessionId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecondCheckConfirmation_pkey" PRIMARY KEY ("sessionId","studentId")
);

-- AddForeignKey
ALTER TABLE "CourseSecurity" ADD CONSTRAINT "CourseSecurity_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecondCheckConfirmation" ADD CONSTRAINT "SecondCheckConfirmation_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecondCheckConfirmation" ADD CONSTRAINT "SecondCheckConfirmation_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
