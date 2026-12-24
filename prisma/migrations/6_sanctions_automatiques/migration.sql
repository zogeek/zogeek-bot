-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN "warnExpiryDays" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Sanction" ADD COLUMN "revokedAt" TIMESTAMP(3),
ADD COLUMN "revokedBy" TEXT;

-- CreateTable
CREATE TABLE "WarnRule" (
    "guildId" TEXT NOT NULL,
    "warns" INTEGER NOT NULL,
    "action" "SanctionType" NOT NULL,
    "durationSeconds" INTEGER,

    CONSTRAINT "WarnRule_pkey" PRIMARY KEY ("guildId","warns")
);
