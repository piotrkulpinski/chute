-- CreateEnum
CREATE TYPE "SesEnforcementStatus" AS ENUM ('healthy', 'probation', 'shutdown', 'unknown');

-- CreateEnum
CREATE TYPE "RateMetric" AS ENUM ('bounce', 'complaint');

-- CreateTable
CREATE TABLE "SesAccountSnapshot" (
    "id" TEXT NOT NULL,
    "stream" "Stream" NOT NULL,
    "region" TEXT NOT NULL,
    "sendingEnabled" BOOLEAN NOT NULL,
    "productionAccessEnabled" BOOLEAN NOT NULL,
    "enforcementStatus" "SesEnforcementStatus" NOT NULL,
    "max24HourSend" DOUBLE PRECISION NOT NULL,
    "maxSendRate" DOUBLE PRECISION NOT NULL,
    "sentLast24Hours" DOUBLE PRECISION NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SesAccountSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateAlert" (
    "id" TEXT NOT NULL,
    "stream" "Stream" NOT NULL,
    "metric" "RateMetric" NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "sends" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "workspaceId" TEXT NOT NULL,

    CONSTRAINT "RateAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SesAccountSnapshot_stream_checkedAt_idx" ON "SesAccountSnapshot"("stream", "checkedAt");

-- CreateIndex
CREATE INDEX "RateAlert_workspaceId_stream_metric_resolvedAt_idx" ON "RateAlert"("workspaceId", "stream", "metric", "resolvedAt");

-- CreateIndex
CREATE INDEX "Message_workspaceId_status_createdAt_idx" ON "Message"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Message_workspaceId_stream_createdAt_idx" ON "Message"("workspaceId", "stream", "createdAt");

-- AddForeignKey
ALTER TABLE "RateAlert" ADD CONSTRAINT "RateAlert_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One open alert per workspace, stream and metric. Prisma cannot express a partial index.
CREATE UNIQUE INDEX "RateAlert_open_key" ON "RateAlert"("workspaceId", "stream", "metric") WHERE "resolvedAt" IS NULL;
