-- CreateTable
CREATE TABLE "Headcount" (
    "sessionId" TEXT NOT NULL,
    "people" INTEGER NOT NULL,
    "marked" INTEGER NOT NULL,
    "countedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Headcount_pkey" PRIMARY KEY ("sessionId")
);

-- AddForeignKey
ALTER TABLE "Headcount" ADD CONSTRAINT "Headcount_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
