-- One transaction, so a failure leaves the database as it was rather than half migrated.
BEGIN;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "marketingDomain" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_marketingDomain_key" ON "Workspace"("marketingDomain");

-- AlterTable: a stored event takes the stream of its message, the account that sent it.
ALTER TABLE "Event" ADD COLUMN     "stream" "Stream";

UPDATE "Event" SET "stream" = "Message"."stream"
FROM "Message"
WHERE "Message"."id" = "Event"."messageId";

ALTER TABLE "Event" ALTER COLUMN "stream" SET NOT NULL;

COMMIT;
