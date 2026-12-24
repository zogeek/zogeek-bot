-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN "starboardChannel" TEXT,
ADD COLUMN "starboardMin" INTEGER NOT NULL DEFAULT 3;

-- CreateTable
CREATE TABLE "StarredMessage" (
    "messageId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "postId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StarredMessage_pkey" PRIMARY KEY ("messageId")
);

-- CreateIndex
CREATE UNIQUE INDEX "StarredMessage_postId_key" ON "StarredMessage"("postId");
