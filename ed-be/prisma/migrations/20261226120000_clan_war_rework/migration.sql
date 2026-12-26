-- AlterEnum
ALTER TYPE "LogType" ADD VALUE 'ClanWarShopPurchase';
ALTER TYPE "LogType" ADD VALUE 'ClanWarEventClosed';

-- AlterTable
ALTER TABLE "ClanCastle" ADD COLUMN "shieldedUntil" TIMESTAMP(6),
ADD COLUMN "shieldBoughtAt" TIMESTAMP(6),
ADD COLUMN "spells" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "alertsSent" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- AlterTable
ALTER TABLE "clan_castle_repair" ADD COLUMN "finishedAt" TIMESTAMP(6);

-- AlterTable
ALTER TABLE "ClanWar" ADD COLUMN "assaultsStartAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "endReason" TEXT,
ADD COLUMN "cost" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "attackerPoints" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "defenderPoints" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "endingAlertSent" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "clan_war_ranking" ADD COLUMN "repelledAssaults" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ClanEvent" ADD COLUMN "closedAt" TIMESTAMP(6),
ADD COLUMN "results" TEXT;

-- CreateTable
CREATE TABLE "clan_war_assault" (
    "id" SERIAL NOT NULL,
    "warId" UUID NOT NULL,
    "playerId" UUID,
    "playerName" TEXT NOT NULL,
    "victory" BOOLEAN NOT NULL,
    "damage" INTEGER NOT NULL,
    "castleLifeAfter" INTEGER NOT NULL,
    "repelledPoints" INTEGER NOT NULL DEFAULT 0,
    "archiveId" TEXT,
    "defenderIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clan_war_assault_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clan_war_assault_warId_createdAt_idx" ON "clan_war_assault"("warId", "createdAt");

-- AddForeignKey
ALTER TABLE "clan_war_assault" ADD CONSTRAINT "clan_war_assault_warId_fkey" FOREIGN KEY ("warId") REFERENCES "ClanWar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clan_war_assault" ADD CONSTRAINT "clan_war_assault_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing wars had no preparation
UPDATE "ClanWar" SET "assaultsStartAt" = "startedAt";

-- The rewards of the past war events were given by hand: they are marked closed so that they are never paid again
UPDATE "ClanEvent" SET "closedAt" = "endDate"
WHERE "eventType" IN ('war', 'mana_war') AND "endDate" < now();

-- Their wars still open end without any change of the final ranking
UPDATE "ClanWar" w SET "winnerClanId" = w."defenderClanId", "endReason" = 'eventClosed'
FROM "ClanEvent" e
WHERE e."id" = w."eventId" AND e."closedAt" IS NOT NULL AND w."winnerClanId" IS NULL;

-- Every castle starts again from zero at each event: those left by the past events go, unless one is in progress
UPDATE "dinoz" SET "unavailableReason" = NULL
WHERE "unavailableReason" = 'defending'
AND NOT EXISTS (SELECT 1 FROM "ClanEvent" WHERE "eventType" IN ('war', 'mana_war') AND "startDate" <= now() AND "endDate" >= now());

UPDATE "dinoz" SET "castleId" = NULL
WHERE "castleId" IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM "ClanEvent" WHERE "eventType" IN ('war', 'mana_war') AND "startDate" <= now() AND "endDate" >= now());

DELETE FROM "ClanCastle"
WHERE NOT EXISTS (SELECT 1 FROM "ClanEvent" WHERE "eventType" IN ('war', 'mana_war') AND "startDate" <= now() AND "endDate" >= now());

-- Repairs that stopped without reaching their last tick were counted as in progress for ever
UPDATE "clan_castle_repair" SET "finishedAt" = now()
WHERE "appliedTicks" >= "totalTicks" OR "appliedTicks" * "hpPerTick" >= 75 OR "endsAt" < now();
