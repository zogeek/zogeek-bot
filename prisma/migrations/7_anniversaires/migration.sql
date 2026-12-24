-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN "birthdayChannel" TEXT,
ADD COLUMN "birthdayHour" INTEGER NOT NULL DEFAULT 9,
ADD COLUMN "birthdayMessage" TEXT,
ADD COLUMN "birthdayRole" TEXT;

-- CreateTable
CREATE TABLE "Birthday" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" INTEGER,
    "month" INTEGER,
    "celebratedAt" TIMESTAMP(3),

    CONSTRAINT "Birthday_pkey" PRIMARY KEY ("guildId","userId")
);

-- CreateIndex
CREATE INDEX "Birthday_guildId_month_day_idx" ON "Birthday"("guildId", "month", "day");
