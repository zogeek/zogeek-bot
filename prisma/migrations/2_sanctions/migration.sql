-- CreateEnum
CREATE TYPE "SanctionType" AS ENUM ('WARN', 'TIMEOUT', 'KICK', 'BAN', 'UNBAN');

-- CreateTable
CREATE TABLE "Sanction" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "moderatorId" TEXT NOT NULL,
    "type" "SanctionType" NOT NULL,
    "reason" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Sanction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Sanction_guildId_userId_createdAt_idx" ON "Sanction"("guildId", "userId", "createdAt" DESC);
