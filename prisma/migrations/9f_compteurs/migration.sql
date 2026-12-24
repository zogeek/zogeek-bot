-- CreateEnum
CREATE TYPE "CounterType" AS ENUM ('MEMBERS', 'HUMANS', 'BOTS', 'BOOSTS', 'ROLE');

-- CreateTable
CREATE TABLE "Counter" (
    "channelId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "type" "CounterType" NOT NULL,
    "roleId" TEXT,
    "template" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("channelId")
);

-- CreateIndex
CREATE INDEX "Counter_guildId_createdAt_idx" ON "Counter"("guildId", "createdAt");
