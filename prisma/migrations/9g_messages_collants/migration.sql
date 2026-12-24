-- CreateTable
CREATE TABLE "StickyMessage" (
    "channelId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StickyMessage_pkey" PRIMARY KEY ("channelId")
);

-- CreateIndex
CREATE INDEX "StickyMessage_guildId_createdAt_idx" ON "StickyMessage"("guildId", "createdAt");
