-- CreateTable
CREATE TABLE "ChannelLock" (
    "channelId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "sendMessages" BOOLEAN,
    "sendMessagesInThreads" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelLock_pkey" PRIMARY KEY ("channelId")
);
