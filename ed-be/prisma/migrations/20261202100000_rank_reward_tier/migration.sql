-- CreateEnum
CREATE TYPE "RankRewardScope" AS ENUM ('clanChampionship');

-- CreateTable
CREATE TABLE "RankRewardTier" (
    "id" SERIAL NOT NULL,
    "scope" "RankRewardScope" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "fromRank" INTEGER NOT NULL,
    "toRank" INTEGER,
    "rewards" JSONB NOT NULL,

    CONSTRAINT "RankRewardTier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RankRewardTier_scope_ownerId_fromRank_key" ON "RankRewardTier"("scope", "ownerId", "fromRank");
