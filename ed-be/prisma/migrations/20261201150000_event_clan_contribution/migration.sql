-- CreateTable
CREATE TABLE "EventClanContribution" (
    "event" "EventType" NOT NULL,
    "season" INTEGER NOT NULL,
    "clanId" INTEGER NOT NULL,
    "playerId" UUID NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EventClanContribution_pkey" PRIMARY KEY ("event","season","clanId","playerId")
);

-- CreateIndex
CREATE INDEX "EventClanContribution_event_season_clanId_idx" ON "EventClanContribution"("event", "season", "clanId");

-- AddForeignKey
ALTER TABLE "EventClanContribution" ADD CONSTRAINT "EventClanContribution_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "Clan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventClanContribution" ADD CONSTRAINT "EventClanContribution_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

