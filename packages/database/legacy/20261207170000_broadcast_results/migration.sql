-- AlterTable
ALTER TABLE "Broadcast" ADD COLUMN     "links" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "safetyStopFrom" TIMESTAMP(3);
