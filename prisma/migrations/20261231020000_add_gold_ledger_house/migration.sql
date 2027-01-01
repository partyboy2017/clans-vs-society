-- D-029 (owner: B): gold history for House vaults. Rows about a vault (an
-- admin edit of its gold, gold lost when an admin disbands it) carry the
-- house's id; rows about a player's purse keep it NULL. Written with
-- IF NOT EXISTS so it can be re-run safely.
ALTER TABLE "GoldLedger" ADD COLUMN IF NOT EXISTS "houseId" INTEGER;
CREATE INDEX IF NOT EXISTS "GoldLedger_houseId_createdAt_idx" ON "GoldLedger"("houseId", "createdAt");
