-- CreateTable
CREATE TABLE "DisabledModule" (
    "guildId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DisabledModule_pkey" PRIMARY KEY ("guildId","module")
);

-- CreateTable
CREATE TABLE "ScheduledTask" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "guildId" TEXT,
    "payload" JSONB NOT NULL,
    "runAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduledTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScheduledTask_failedAt_runAt_idx" ON "ScheduledTask"("failedAt", "runAt");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduledTask_type_key_key" ON "ScheduledTask"("type", "key");

-- Reprend les anciens réglages avant de supprimer leurs colonnes
INSERT INTO "DisabledModule" ("guildId", "module")
SELECT "guildId", 'economy' FROM "GuildConfig" WHERE NOT "economyEnabled"
UNION ALL
SELECT "guildId", 'levels' FROM "GuildConfig" WHERE NOT "xpEnabled";

-- AlterTable
ALTER TABLE "GuildConfig" DROP COLUMN "economyEnabled",
DROP COLUMN "xpEnabled";
