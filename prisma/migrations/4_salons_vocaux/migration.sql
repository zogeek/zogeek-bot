-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN "voiceHub" TEXT,
ADD COLUMN "voiceName" TEXT;

-- CreateTable
CREATE TABLE "TempVoice" (
    "channelId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "hubId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TempVoice_pkey" PRIMARY KEY ("channelId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TempVoice_guildId_ownerId_key" ON "TempVoice"("guildId", "ownerId");
