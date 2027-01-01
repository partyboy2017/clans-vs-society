-- D-021 (owner: A): make the live column defaults on "Stats" match
-- schema.prisma. The first migration created some columns with old defaults
-- (e.g. energy 80, stats 5, gold 50); schema.prisma says 100 / 0 / 0. The game
-- always writes explicit starting values at character creation, so this only
-- changes defaults, never data. Safe to re-run (SET DEFAULT is idempotent),
-- and a column that doesn't exist in this database is skipped, not an error.
-- The admin panel's "Check database defaults" button compares the two.
DO $$
DECLARE
  d RECORD;
BEGIN
  FOR d IN SELECT * FROM (VALUES
    ('level',        '1'),
    ('xp',           '0'),
    ('statPoints',   '0'),
    ('strength',     '0'),
    ('defense',      '0'),
    ('speed',        '0'),
    ('dexterity',    '0'),
    ('intelligence', '0'),
    ('health',       '100'),
    ('maxHealth',    '100'),
    ('energy',       '100'),
    ('maxEnergy',    '100'),
    ('gold',         '0'),
    ('hasWagon',     'false'),
    ('wagonTier',    '0'),
    ('inJail',       'false'),
    ('inHospital',   'false')
  ) AS t(col, def)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'Stats' AND column_name = d.col
    ) THEN
      EXECUTE format('ALTER TABLE "Stats" ALTER COLUMN %I SET DEFAULT %s', d.col, d.def);
    END IF;
  END LOOP;
END $$;
