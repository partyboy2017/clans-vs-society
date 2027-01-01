-- Energy-action throttle: when the lord last took an energy-spending action.
ALTER TABLE "Stats" ADD COLUMN IF NOT EXISTS "lastActionAt" TIMESTAMP(3);

-- Energy can never go below zero. Clear any negatives left by the old
-- double-spend bug first, then add the guard (skipped if it already exists).
UPDATE "Stats" SET "energy" = 0 WHERE "energy" < 0;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Stats_energy_nonnegative') THEN
    ALTER TABLE "Stats" ADD CONSTRAINT "Stats_energy_nonnegative" CHECK ("energy" >= 0);
  END IF;
END $$;
