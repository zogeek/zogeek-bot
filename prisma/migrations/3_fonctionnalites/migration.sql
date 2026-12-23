-- AlterEnum
ALTER TYPE "TransactionType" ADD VALUE 'SELL_SHOP';
ALTER TYPE "TransactionType" ADD VALUE 'CRIME';
ALTER TYPE "TransactionType" ADD VALUE 'ROB';
ALTER TYPE "TransactionType" ADD VALUE 'ADMIN';

-- DropIndex
DROP INDEX "Item_name_key";

-- AlterTable
ALTER TABLE "Item" ADD COLUMN "available" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "guildId" TEXT,
ADD COLUMN "roleId" TEXT;

-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN "autoRole" TEXT,
ADD COLUMN "goodbyeMessage" TEXT,
ADD COLUMN "minAccountAgeDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "raidJoins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "raidSeconds" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN "ticketCategory" TEXT,
ADD COLUMN "ticketRole" TEXT,
ADD COLUMN "verifiedRole" TEXT,
ADD COLUMN "welcomeMessage" TEXT;

-- CreateTable
CREATE TABLE "LevelReward" (
    "guildId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "roleId" TEXT NOT NULL,

    CONSTRAINT "LevelReward_pkey" PRIMARY KEY ("guildId","level")
);

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "channelId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "claimedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Giveaway" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "hostId" TEXT NOT NULL,
    "prize" TEXT NOT NULL,
    "winnerCount" INTEGER NOT NULL,
    "requiredRole" TEXT,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "winnerIds" TEXT[],
    "drawnAt" TIMESTAMP(3),
    "announcedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Giveaway_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GiveawayEntry" (
    "giveawayId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "GiveawayEntry_pkey" PRIMARY KEY ("giveawayId","userId")
);

-- CreateTable
CREATE TABLE "Backup" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Backup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Item_guildId_name_key" ON "Item"("guildId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_channelId_key" ON "Ticket"("channelId");

-- CreateIndex
CREATE INDEX "Ticket_guildId_ownerId_idx" ON "Ticket"("guildId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_guildId_number_key" ON "Ticket"("guildId", "number");

-- CreateIndex
CREATE INDEX "Giveaway_guildId_createdAt_idx" ON "Giveaway"("guildId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Backup_guildId_createdAt_idx" ON "Backup"("guildId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "GiveawayEntry" ADD CONSTRAINT "GiveawayEntry_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway"("id") ON DELETE CASCADE ON UPDATE CASCADE;
