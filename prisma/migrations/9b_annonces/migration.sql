-- CreateEnum
CREATE TYPE "AnnouncementRepeat" AS ENUM ('ONCE', 'DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY');

-- CreateTable
CREATE TABLE "Announcement" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "roleId" TEXT,
    "content" TEXT NOT NULL,
    "repeat" "AnnouncementRepeat" NOT NULL DEFAULT 'ONCE',
    "minute" INTEGER NOT NULL,
    "day" INTEGER NOT NULL,
    "nextRunAt" TIMESTAMP(3),
    "problem" TEXT,
    "createdBy" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Announcement_guildId_nextRunAt_idx" ON "Announcement"("guildId", "nextRunAt");
