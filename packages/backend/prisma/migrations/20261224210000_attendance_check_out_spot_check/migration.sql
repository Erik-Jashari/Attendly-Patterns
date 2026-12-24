-- Exit scan and name check: two optional times on the attendance record. Existing records keep them empty.
ALTER TABLE "AttendanceRecord" ADD COLUMN "calledAt" TIMESTAMP(3),
ADD COLUMN "leftAt" TIMESTAMP(3);
