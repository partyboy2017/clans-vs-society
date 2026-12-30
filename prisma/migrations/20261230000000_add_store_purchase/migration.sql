-- Store purchase limits (D-038): one row per store purchase, for the rolling
-- 24-hour limit per item. Written with IF NOT EXISTS so it can be re-run safely.
CREATE TABLE IF NOT EXISTS "StorePurchase" (
    "id"        SERIAL NOT NULL,
    "userId"    INTEGER NOT NULL,
    "itemId"    INTEGER NOT NULL,
    "quantity"  INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StorePurchase_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "StorePurchase_userId_itemId_createdAt_idx" ON "StorePurchase"("userId", "itemId", "createdAt");
CREATE INDEX IF NOT EXISTS "StorePurchase_createdAt_idx" ON "StorePurchase"("createdAt");
