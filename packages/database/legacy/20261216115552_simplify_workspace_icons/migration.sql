/*
  Warnings:

  - You are about to drop the column `faviconDomain` on the `Workspace` table. All the data in the column will be lost.
  - You are about to drop the column `iconHash` on the `Workspace` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "Workspace" DROP COLUMN "faviconDomain",
DROP COLUMN "iconHash";
