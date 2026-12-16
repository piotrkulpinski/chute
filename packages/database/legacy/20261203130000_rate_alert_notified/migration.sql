-- AlterTable
ALTER TABLE "RateAlert" ADD COLUMN     "notifiedAt" TIMESTAMP(3);

-- An alert opened before this column existed was posted when it opened.
UPDATE "RateAlert" SET "notifiedAt" = "openedAt";

-- CreateIndex
CREATE INDEX "Message_createdAt_idx" ON "Message"("createdAt");
