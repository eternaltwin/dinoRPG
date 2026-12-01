-- Event progressions are now split by season (the year the event occurrence started).
-- Rows of past seasons stay in the table as an archive; a new season starts at 0.

-- AlterTable
ALTER TABLE "Events" ADD COLUMN "season" INTEGER;

-- Existing rows come from CHRISTMAS 2025 (December 2025) and VALENTINE 2026 (February 2026)
UPDATE "Events" SET "season" = 2025 WHERE "event" = 'CHRISTMAS';
UPDATE "Events" SET "season" = 2026 WHERE "event" = 'VALENTINE';

ALTER TABLE "Events" ALTER COLUMN "season" SET NOT NULL;

-- Rebuild the primary key with the season
ALTER TABLE "Events" DROP CONSTRAINT "Events_pkey",
ADD CONSTRAINT "Events_pkey" PRIMARY KEY ("event", "season", "playerId");
