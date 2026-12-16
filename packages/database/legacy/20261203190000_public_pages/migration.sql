-- AlterEnum
ALTER TYPE "SubscriptionSource" ADD VALUE 'one_click';
ALTER TYPE "SubscriptionSource" ADD VALUE 'preferences';

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "confirmRedirectUrl" TEXT;
