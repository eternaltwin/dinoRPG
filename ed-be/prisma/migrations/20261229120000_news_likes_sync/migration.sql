-- DropForeignKey
ALTER TABLE "NewsLike" DROP CONSTRAINT "NewsLike_newsId_fkey";

-- AlterTable
ALTER TABLE "NewsLike" ADD COLUMN     "synced" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "NewsUnlike" (
    "newsId" INTEGER NOT NULL,
    "playerId" UUID NOT NULL,

    CONSTRAINT "NewsUnlike_pkey" PRIMARY KEY ("newsId","playerId")
);

-- AddForeignKey
ALTER TABLE "NewsLike" ADD CONSTRAINT "NewsLike_newsId_fkey" FOREIGN KEY ("newsId") REFERENCES "news"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NewsUnlike" ADD CONSTRAINT "NewsUnlike_newsId_fkey" FOREIGN KEY ("newsId") REFERENCES "news"("id") ON DELETE CASCADE ON UPDATE CASCADE;
