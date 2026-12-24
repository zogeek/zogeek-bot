-- CreateTable
CREATE TABLE "TempRole" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "givenBy" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TempRole_pkey" PRIMARY KEY ("guildId","userId","roleId")
);

-- CreateIndex
CREATE INDEX "TempRole_guildId_expiresAt_idx" ON "TempRole"("guildId", "expiresAt");
