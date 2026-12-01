-- CreateTable
CREATE TABLE "EventClosure" (
    "event" "EventType" NOT NULL,
    "season" INTEGER NOT NULL,
    "closedAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventClosure_pkey" PRIMARY KEY ("event","season")
);

-- CreateTable
CREATE TABLE "EventClanRanking" (
    "event" "EventType" NOT NULL,
    "season" INTEGER NOT NULL,
    "clanId" INTEGER NOT NULL,
    "clanName" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,

    CONSTRAINT "EventClanRanking_pkey" PRIMARY KEY ("event","season","clanId")
);

-- CreateIndex
CREATE INDEX "EventClanRanking_event_season_rank_idx" ON "EventClanRanking"("event", "season", "rank");

-- AddForeignKey
ALTER TABLE "EventClanRanking" ADD CONSTRAINT "EventClanRanking_event_season_fkey" FOREIGN KEY ("event", "season") REFERENCES "EventClosure"("event", "season") ON DELETE CASCADE ON UPDATE CASCADE;

