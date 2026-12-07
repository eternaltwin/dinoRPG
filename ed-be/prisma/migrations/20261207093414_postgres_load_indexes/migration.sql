-- Indexes on the foreign keys and filters read on every request (market, unlockable skills, dojo
-- opponents, scheduled tasks): without them, PostgreSQL reads these tables in full.
--
-- Plain CREATE INDEX: Prisma runs a migration in one transaction, where CONCURRENTLY is refused.
-- The largest table (dinoz_skill_unlockable, ~700k rows of integers) is indexed in a few seconds,
-- during which its writes wait.

-- CreateIndex
CREATE INDEX "Offer_status_endDate_idx" ON "Offer"("status", "endDate");

-- CreateIndex
CREATE INDEX "Offer_sellerId_idx" ON "Offer"("sellerId");

-- CreateIndex
CREATE INDEX "Offer_dinozId_idx" ON "Offer"("dinozId");

-- CreateIndex
CREATE INDEX "OfferBid_offerId_value_idx" ON "OfferBid"("offerId", "value" DESC);

-- CreateIndex
CREATE INDEX "OfferBid_userId_idx" ON "OfferBid"("userId");

-- CreateIndex
CREATE INDEX "OfferItem_offerId_idx" ON "OfferItem"("offerId");

-- CreateIndex
CREATE INDEX "dinoz_level_id_idx" ON "dinoz"("level", "id");

-- CreateIndex
CREATE INDEX "dinoz_castleId_idx" ON "dinoz"("castleId");

-- CreateIndex
CREATE INDEX "dinoz_concentrationId_idx" ON "dinoz"("concentrationId");

-- CreateIndex
CREATE INDEX "dinoz_resting_idx" ON "dinoz"("id") WHERE ("unavailableReason" = 'resting');

-- CreateIndex
CREATE INDEX "dinoz_unavailable_until_idx" ON "dinoz"("unavailableUntil") WHERE ("unavailableUntil" IS NOT NULL);

-- CreateIndex
CREATE INDEX "dinoz_skill_unlockable_dinozId_idx" ON "dinoz_skill_unlockable"("dinozId");

-- CreateIndex
CREATE INDEX "dinoz_skill_unlockable_gameDinozId_idx" ON "dinoz_skill_unlockable"("gameDinozId");

-- Vacuum and analyze these often updated tables once 2% of their rows changed, instead of 20% by
-- default: they keep fewer dead rows and fresher statistics.
ALTER TABLE "dinoz" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "dinoz_skill_unlockable" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "ranking" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
