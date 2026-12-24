-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN "inviteTracking" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Arrival" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "inviterId" TEXT,
    "code" TEXT,
    "recent" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" TIMESTAMP(3) NOT NULL,
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "Arrival_pkey" PRIMARY KEY ("guildId","userId")
);

-- CreateIndex
CREATE INDEX "Arrival_guildId_inviterId_joinedAt_idx" ON "Arrival"("guildId", "inviterId", "joinedAt");

-- CreateIndex
CREATE INDEX "Arrival_leftAt_idx" ON "Arrival"("leftAt");
