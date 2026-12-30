-- Player analytics for the admin panel: gold ledger, level history, playtime.
-- Written with IF NOT EXISTS so it can be re-run safely.

-- GoldLedger: one row per change to a player's gold.
CREATE TABLE IF NOT EXISTS "GoldLedger" (
    "id"           SERIAL NOT NULL,
    "userId"       INTEGER NOT NULL,
    "amount"       INTEGER NOT NULL,
    "source"       TEXT NOT NULL,
    "ref"          TEXT,
    "balanceAfter" INTEGER,
    "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GoldLedger_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "GoldLedger_userId_createdAt_idx" ON "GoldLedger"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "GoldLedger_source_createdAt_idx" ON "GoldLedger"("source", "createdAt");
CREATE INDEX IF NOT EXISTS "GoldLedger_createdAt_idx" ON "GoldLedger"("createdAt");

-- LevelUp: first time each player reached each level.
CREATE TABLE IF NOT EXISTS "LevelUp" (
    "id"                 SERIAL NOT NULL,
    "userId"             INTEGER NOT NULL,
    "level"              INTEGER NOT NULL,
    "reachedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "secondsSinceSignup" INTEGER NOT NULL,
    CONSTRAINT "LevelUp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LevelUp_userId_level_key" ON "LevelUp"("userId", "level");
CREATE INDEX IF NOT EXISTS "LevelUp_level_idx" ON "LevelUp"("level");

-- PlayDay: active play seconds per player per UTC day.
CREATE TABLE IF NOT EXISTS "PlayDay" (
    "userId"  INTEGER NOT NULL,
    "day"     DATE NOT NULL,
    "seconds" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PlayDay_pkey" PRIMARY KEY ("userId", "day")
);
CREATE INDEX IF NOT EXISTS "PlayDay_day_idx" ON "PlayDay"("day");
