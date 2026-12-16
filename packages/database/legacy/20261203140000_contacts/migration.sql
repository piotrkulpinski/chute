-- CreateEnum
CREATE TYPE "ContactPropertyType" AS ENUM ('string', 'number', 'boolean', 'date', 'enum');

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "firstName" TEXT,
ADD COLUMN     "lastClickedAt" TIMESTAMP(3),
ADD COLUMN     "lastName" TEXT,
ADD COLUMN     "properties" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "source" TEXT;

-- CreateTable
CREATE TABLE "ContactProperty" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ContactPropertyType" NOT NULL,
    "label" TEXT NOT NULL,
    "options" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "workspaceId" TEXT NOT NULL,

    CONSTRAINT "ContactProperty_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContactProperty_workspaceId_name_key" ON "ContactProperty"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "Contact_workspaceId_createdAt_idx" ON "Contact"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "Contact_workspaceId_status_createdAt_idx" ON "Contact"("workspaceId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "ContactProperty" ADD CONSTRAINT "ContactProperty_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

