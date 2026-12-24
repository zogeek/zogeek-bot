-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN "reportsChannel" TEXT,
ADD COLUMN "reportsRole" TEXT;

-- CreateTable
CREATE TABLE "Report" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "channelId" TEXT NOT NULL,
    "postId" TEXT,
    "targetId" TEXT NOT NULL,
    "sourceId" TEXT,
    "messageId" TEXT,
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "handledBy" TEXT,
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportEntry" (
    "reportId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportEntry_pkey" PRIMARY KEY ("reportId","reporterId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Report_guildId_number_key" ON "Report"("guildId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Report_guildId_messageId_key" ON "Report"("guildId", "messageId");

-- CreateIndex
CREATE INDEX "Report_guildId_status_idx" ON "Report"("guildId", "status");

-- CreateIndex
CREATE INDEX "Report_guildId_targetId_idx" ON "Report"("guildId", "targetId");

-- CreateIndex
CREATE INDEX "ReportEntry_reporterId_createdAt_idx" ON "ReportEntry"("reporterId", "createdAt");

-- AddForeignKey
ALTER TABLE "ReportEntry" ADD CONSTRAINT "ReportEntry_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
