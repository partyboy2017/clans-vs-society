-- Storehouse in Aurelia (D-048): items a lord keeps at home, outside their
-- carry limit. One row per lord per item. Written with IF NOT EXISTS so it can
-- be re-run safely.
CREATE TABLE IF NOT EXISTS "StashItem" (
    "userId"   INTEGER NOT NULL,
    "itemId"   INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "StashItem_pkey" PRIMARY KEY ("userId", "itemId")
);
CREATE INDEX IF NOT EXISTS "Inventory_userId_idx" ON "Inventory"("userId");
