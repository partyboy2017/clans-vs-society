-- Blessing (CLERIC_3, D-013 option 3): a Cleric with Blessing starts every
-- monster fight with a 20 HP shield that soaks monster damage before HP.
-- Stored per fight on the CombatSession; ends when the session is deleted.
ALTER TABLE "CombatSession" ADD COLUMN IF NOT EXISTS "shieldHp" INTEGER NOT NULL DEFAULT 0;
