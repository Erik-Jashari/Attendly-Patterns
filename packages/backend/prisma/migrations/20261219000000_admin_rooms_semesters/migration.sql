-- Admin (shared work): rooms with a location, semesters as a table instead of a text field on Course.

-- CreateTable
CREATE TABLE "Room" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "building" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "radiusMeters" INTEGER NOT NULL DEFAULT 50,
    "capacity" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Semester" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "holidays" DATE[],

    CONSTRAINT "Semester_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Room_name_key" ON "Room"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Semester_name_key" ON "Semester"("name");

-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "lateAfterMinutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "requireLocation" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "semesterId" TEXT;

-- Keep the data: every old semester text becomes a Semester (the admin corrects its dates later).
INSERT INTO "Semester" ("id", "name", "startDate", "endDate", "holidays")
SELECT gen_random_uuid()::text, "semester", CURRENT_DATE, CURRENT_DATE + 120, ARRAY[]::DATE[]
FROM (SELECT DISTINCT "semester" FROM "Course") AS old;

UPDATE "Course" c SET "semesterId" = s."id" FROM "Semester" s WHERE s."name" = c."semester";

ALTER TABLE "Course" DROP COLUMN "semester";

-- CreateIndex
CREATE INDEX "Course_semesterId_idx" ON "Course"("semesterId");

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_semesterId_fkey" FOREIGN KEY ("semesterId") REFERENCES "Semester"("id") ON DELETE SET NULL ON UPDATE CASCADE;
