/*
  Warnings:

  - You are about to drop the column `connexionToken` on the `player` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "player" DROP COLUMN "connexionToken";

-- CreateTable
CREATE TABLE "player_session" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "secretHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "player_session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "player_session_secretHash_key" ON "player_session"("secretHash");

-- CreateIndex
CREATE INDEX "player_session_playerId_idx" ON "player_session"("playerId");

-- CreateIndex
CREATE INDEX "player_session_expiresAt_idx" ON "player_session"("expiresAt");

-- AddForeignKey
ALTER TABLE "player_session" ADD CONSTRAINT "player_session_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
