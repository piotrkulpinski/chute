-- One transaction, so a failure leaves the database as it was rather than half migrated.
BEGIN;

-- CreateEnum
CREATE TYPE "BlockKind" AS ENUM ('address', 'domain');

-- CreateEnum
CREATE TYPE "BlockAction" AS ENUM ('block', 'allow');

-- CreateEnum
CREATE TYPE "RejectReason" AS ENUM ('invalid_format', 'no_mail_host', 'disposable', 'blocked');

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "rejectReason" "RejectReason";

-- AlterTable
ALTER TABLE "Suppression" ADD COLUMN     "sourceWorkspaceId" TEXT,
ALTER COLUMN "workspaceId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SuppressionRemoval" ALTER COLUMN "workspaceId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "DisposableDomain" (
    "id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DisposableDomain_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailHostCheck" (
    "id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "hasMailHost" BOOLEAN NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailHostCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Block" (
    "id" TEXT NOT NULL,
    "action" "BlockAction" NOT NULL DEFAULT 'block',
    "kind" "BlockKind" NOT NULL,
    "value" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "Block_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DisposableDomain_domain_key" ON "DisposableDomain"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "MailHostCheck_domain_key" ON "MailHostCheck"("domain");

-- CreateIndex
CREATE INDEX "Block_createdAt_idx" ON "Block"("createdAt");

-- CreateIndex
CREATE INDEX "Block_createdById_idx" ON "Block"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "Block_action_kind_value_key" ON "Block"("action", "kind", "value");

-- CreateIndex
CREATE INDEX "Contact_email_idx" ON "Contact"("email");

-- CreateIndex
CREATE INDEX "Message_workspaceId_to_status_idx" ON "Message"("workspaceId", "to", "status");

-- CreateIndex
CREATE INDEX "Suppression_sourceWorkspaceId_idx" ON "Suppression"("sourceWorkspaceId");

-- CreateIndex
CREATE INDEX "Suppression_email_idx" ON "Suppression"("email");

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Suppression" ADD CONSTRAINT "Suppression_sourceWorkspaceId_fkey" FOREIGN KEY ("sourceWorkspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Every stored suppression came from its own workspace's mail or API key.
UPDATE "Suppression" SET "sourceWorkspaceId" = "workspaceId";

-- A permanent bounce holds in every workspace, since they all send through one SES account. Each
-- bounced address keeps its oldest row, made account-wide, and loses the rest.
DELETE FROM "Suppression" AS duplicate
USING "Suppression" AS kept
WHERE duplicate."reason" = 'bounce'::"SuppressionReason"
  AND kept."reason" = 'bounce'::"SuppressionReason"
  AND kept."email" = duplicate."email"
  AND (kept."createdAt", kept."id") < (duplicate."createdAt", duplicate."id");

UPDATE "Suppression" SET "workspaceId" = NULL WHERE "reason" = 'bounce'::"SuppressionReason";

-- One account-wide row per address. Prisma cannot express a partial index, so it lives here only.
CREATE UNIQUE INDEX "Suppression_account_email_key" ON "Suppression"("email") WHERE "workspaceId" IS NULL;

-- A contact at a bounced address is `bounced` in every workspace, as a new bounce would mark it.
-- A contact that complained or unsubscribed keeps its status: the person asked for no more email.
-- A pending contact stays pending, so lifting the bounce never activates it without a confirmation.
UPDATE "Contact" AS contact
SET "status" = 'bounced'::"ContactStatus", "updatedAt" = CURRENT_TIMESTAMP
FROM "Suppression" AS suppression
WHERE suppression."workspaceId" IS NULL
  AND suppression."email" = contact."email"
  AND contact."status" NOT IN ('bounced', 'complained', 'unsubscribed', 'pending');

COMMIT;
