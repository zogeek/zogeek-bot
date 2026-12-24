-- CreateTable
CREATE TABLE "YoutubeFollow" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "youtubeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "roleId" TEXT,
    "template" TEXT,
    "shorts" BOOLEAN NOT NULL DEFAULT true,
    "seen" TEXT[],
    "createdBy" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "YoutubeFollow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "YoutubeFollow_youtubeId_idx" ON "YoutubeFollow"("youtubeId");

-- CreateIndex
CREATE UNIQUE INDEX "YoutubeFollow_guildId_youtubeId_key" ON "YoutubeFollow"("guildId", "youtubeId");
