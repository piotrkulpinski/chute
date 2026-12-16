-- CreateEnum
CREATE TYPE "ConsentMethod" AS ENUM ('double_opt_in', 'import', 'api');

-- AlterEnum
ALTER TYPE "SubscriptionSource" ADD VALUE 'confirmation';

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "tokenSecret" TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

-- CreateTable
CREATE TABLE "Consent" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "method" "ConsentMethod" NOT NULL,
    "topicKeys" TEXT[],
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "pageUrl" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT,

    CONSTRAINT "Consent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Consent_contactId_requestedAt_idx" ON "Consent"("contactId", "requestedAt");

-- CreateIndex
CREATE INDEX "Consent_workspaceId_email_idx" ON "Consent"("workspaceId", "email");

-- AddForeignKey
ALTER TABLE "Consent" ADD CONSTRAINT "Consent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Consent" ADD CONSTRAINT "Consent_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

