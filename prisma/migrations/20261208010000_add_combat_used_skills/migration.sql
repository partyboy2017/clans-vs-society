-- Active skills as combat actions (D-002): each skill usable once per fight.
-- Tracks the skill keys already used in the current monster fight.
-- NOTE: no earlier migration creates "CombatSession" (schema drift); this
-- assumes the table exists, as it does on the live database.
ALTER TABLE "CombatSession" ADD COLUMN IF NOT EXISTS "usedSkills" TEXT[] DEFAULT ARRAY[]::TEXT[];
