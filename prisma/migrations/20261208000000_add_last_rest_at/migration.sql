-- Rest at the Inn: 5-minute cooldown (D-001). Nullable — null means "never rested".
-- IF NOT EXISTS so this applies cleanly even if the column was pushed by hand.
ALTER TABLE "Stats" ADD COLUMN IF NOT EXISTS "lastRestAt" TIMESTAMP(3);

-- Per-location NPC raid cooldowns. These columns are in schema.prisma but no
-- earlier migration creates them (schema drift), so make sure they exist.
ALTER TABLE "Stats" ADD COLUMN IF NOT EXISTS "lastRaidVillageAt"  TIMESTAMP(3);
ALTER TABLE "Stats" ADD COLUMN IF NOT EXISTS "lastRaidCaravanAt"  TIMESTAMP(3);
ALTER TABLE "Stats" ADD COLUMN IF NOT EXISTS "lastRaidManorAt"    TIMESTAMP(3);
ALTER TABLE "Stats" ADD COLUMN IF NOT EXISTS "lastRaidTreasuryAt" TIMESTAMP(3);
