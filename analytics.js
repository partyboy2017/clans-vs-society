// analytics.js — player analytics for the admin panel.
//
// Exposes:
//   recordGold(db, userId, amount, source, ref)  — one GoldLedger row per gold change
//   recordLevelUp(db, userId, level, signupAt)   — one LevelUp row per level gained
//   recordPlaytime(prisma, userId, prevMs, nowMs) — adds active seconds to PlayDay
//   recordHouseGold(db, houseId, userId, amount, source, ref) — one GoldLedger row per vault change made outside a purse
//   pruneAnalytics(prisma)                        — retention, run by the hourly job (nothing is pruned now, D-028)
//   registerAnalyticsRoutes(app, deps)            — /api/admin/analytics/* (admins only)
//
// Gold ledger: every change to a player's gold (Stats.gold) writes one row in
// the same database transaction as the change. If the ledger write fails, the
// game action fails and rolls back, so the ledger and the balances never drift
// apart. House vault gold (House.gold) is not a player balance. It is ledgered
// when it moves into or out of a player's purse (a purse row, houseId NULL),
// and when it changes without a purse being involved (D-029): an admin edit of
// the vault (house_vault_admin) and vault gold lost when an admin disbands the
// house (house_disband). Those vault rows set houseId, put the house's Lord in
// userId, the acting admin in ref ("admin:<id>") and the vault's gold after the
// change in balanceAfter. A player's purse history is the rows with houseId NULL.
//
// Playtime: admin.js writes User.lastSeenAt at most once a minute per player,
// on any signed-in request. When two of those writes are at most
// PLAYTIME_GAP_MS apart, the time between them (capped at
// PLAYTIME_CAP_SECONDS) is added to that player's PlayDay row for the UTC day.
// A longer gap counts as a break and adds nothing. So playtime counts time
// with page activity, not time a tab sits open and idle.

// ─── Settings ─────────────────────────────────────────────────────────────────

// Retention in days; null = keep forever. D-028 (owner: C): all analytics
// history is kept forever. LevelUp rows are always kept (one per player per level).
const GOLD_LEDGER_KEEP_DAYS = null;
const PLAY_DAY_KEEP_DAYS    = null;

const PLAYTIME_GAP_MS      = 150 * 1000; // presence writes further apart than this = a break
const PLAYTIME_CAP_SECONDS = 120;        // most a single gap can add

const ANALYTICS_DAYS = 30;               // window for the daily charts and tables

// Every source tag the ledger uses. `kind` says how the admin charts treat it:
//   faucet   — gold created by the game
//   sink     — gold removed from the game
//   transfer — gold moved between players (or out of a house vault)
//   admin    — set by an admin; counted as created or destroyed by its sign
const GOLD_SOURCES = {
  signup:          { kind: 'faucet',   label: 'Starting gold' },
  raid_npc:        { kind: 'faucet',   label: 'Raids (locations)' },
  monster:         { kind: 'faucet',   label: 'Monster fights' },
  tale_price:      { kind: 'faucet',   label: 'Bard tale-price' },
  skill_bonus:     { kind: 'faucet',   label: 'Skill gold (Backstab, Ballad)' },
  sell_vendor:     { kind: 'faucet',   label: 'Sold to the General Store' },
  item_use:        { kind: 'faucet',   label: 'Used an item that gives gold' },
  rest:            { kind: 'sink',     label: 'Rest at the Inn' },
  shop_buy:        { kind: 'sink',     label: 'Bought from the General Store' },
  wagon:           { kind: 'sink',     label: 'Wagon build / upgrade' },
  house_create:    { kind: 'sink',     label: 'Founded a house' },
  market_fee:      { kind: 'sink',     label: 'Market listing fee' },
  travel:          { kind: 'sink',     label: 'Travel' },
  pvp_won:         { kind: 'transfer', label: 'PvP: gold taken' },
  pvp_lost:        { kind: 'transfer', label: 'PvP: gold lost (defender)' },
  market_buy:      { kind: 'transfer', label: 'Market: bought' },
  market_sell:     { kind: 'transfer', label: 'Market: sold' },
  house_vault_in:  { kind: 'transfer', label: 'Put into a house vault' },
  house_vault_out: { kind: 'transfer', label: 'Taken from a house vault' },
  house_disband:   { kind: 'sink',     label: 'Vault gold lost: house disbanded by an admin' },
  house_vault_admin: { kind: 'admin',  label: 'Admin edit of a house vault' },
  admin_edit:      { kind: 'admin',    label: 'Admin edit' },
  other:           { kind: 'admin',    label: 'Other' },
};

// ─── Writers (called inside game transactions) ────────────────────────────────

// Records one gold change. Call it inside the same transaction as the change,
// after the Stats update, with `db` = the transaction client (or the base
// client inside an array-form $transaction). `amount` is signed: positive for
// gold gained, negative for gold spent or lost. balanceAfter is read from the
// Stats row in the same statement, so it is the balance right after the change.
// Returns the Prisma query (await it, or put it in a $transaction array), or
// null when amount is 0 (nothing to record).
function recordGold(db, userId, amount, source, ref = null) {
  const amt = Math.trunc(Number(amount) || 0);
  if (!amt) return null;
  const src = Object.prototype.hasOwnProperty.call(GOLD_SOURCES, source) ? source : 'other';
  const r = ref == null ? null : String(ref).slice(0, 200);
  return db.$executeRaw`
    INSERT INTO "GoldLedger" ("userId", "amount", "source", "ref", "balanceAfter", "createdAt")
    SELECT ${userId}, ${amt}, ${src}, ${r}, s."gold", ${new Date()}
    FROM "Stats" s WHERE s."userId" = ${userId}`;
}

// Records one change to a House vault's gold that no purse is part of (D-029):
// house_vault_admin (admin edit) or house_disband (vault gold lost when an
// admin disbands the house). Call it inside the same transaction, after the
// House update; balanceAfter is the vault's gold read in the same statement.
// userId = the house's Lord (so the row sits with a player, like admin_edit
// rows do), ref = who did it, e.g. "admin:7". Returns null when amount is 0.
function recordHouseGold(db, houseId, userId, amount, source, ref = null) {
  const amt = Math.trunc(Number(amount) || 0);
  if (!amt) return null;
  const src = Object.prototype.hasOwnProperty.call(GOLD_SOURCES, source) ? source : 'other';
  const r = ref == null ? null : String(ref).slice(0, 200);
  return db.$executeRaw`
    INSERT INTO "GoldLedger" ("userId", "houseId", "amount", "source", "ref", "balanceAfter", "createdAt")
    SELECT ${userId}, h."id", ${amt}, ${src}, ${r}, h."gold", ${new Date()}
    FROM "House" h WHERE h."id" = ${houseId}`;
}

// Records that a player reached `level` for the first time. A player who
// reaches the same level again (after an admin lowered it) keeps the first row.
function recordLevelUp(db, userId, level, signupAt) {
  const now = new Date();
  const since = signupAt ? Math.max(0, Math.round((now - new Date(signupAt)) / 1000)) : 0;
  return db.$executeRaw`
    INSERT INTO "LevelUp" ("userId", "level", "reachedAt", "secondsSinceSignup")
    VALUES (${userId}, ${level}, ${now}, ${since})
    ON CONFLICT ("userId", "level") DO NOTHING`;
}

// UTC calendar day of a timestamp, as 'YYYY-MM-DD'.
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);

// Seconds to add for a presence write at nowMs when the previous one was at
// prevMs. 0 when there is no previous write or the gap was a break.
function playtimeSeconds(prevMs, nowMs) {
  if (!prevMs || !nowMs) return 0;
  const gap = nowMs - prevMs;
  if (gap <= 0 || gap > PLAYTIME_GAP_MS) return 0;
  return Math.min(PLAYTIME_CAP_SECONDS, Math.round(gap / 1000));
}

// Adds active seconds to today's PlayDay row (atomic insert-or-increment).
// Fire-and-forget from the presence middleware; never blocks a request.
function recordPlaytime(prisma, userId, prevMs, nowMs) {
  const secs = playtimeSeconds(prevMs, nowMs);
  if (!secs) return null;
  return prisma.$executeRaw`
    INSERT INTO "PlayDay" ("userId", "day", "seconds")
    VALUES (${userId}, ${utcDay(nowMs)}::date, ${secs})
    ON CONFLICT ("userId", "day") DO UPDATE SET "seconds" = "PlayDay"."seconds" + EXCLUDED."seconds"`;
}

// ─── Retention ────────────────────────────────────────────────────────────────

// A table with a null keep-days setting is never pruned (D-028: forever).
async function pruneAnalytics(prisma) {
  if (GOLD_LEDGER_KEEP_DAYS != null) {
    const ledgerCut = new Date(Date.now() - GOLD_LEDGER_KEEP_DAYS * 864e5);
    await prisma.$executeRaw`DELETE FROM "GoldLedger" WHERE "createdAt" < ${ledgerCut}`;
  }
  if (PLAY_DAY_KEEP_DAYS != null) {
    const dayCut = utcDay(Date.now() - PLAY_DAY_KEEP_DAYS * 864e5);
    await prisma.$executeRaw`DELETE FROM "PlayDay" WHERE "day" < ${dayCut}::date`;
  }
}

// ─── Admin routes ─────────────────────────────────────────────────────────────

// Level history backfill: turns old "Reached Level N!" activity entries into
// LevelUp rows. Uses the earliest entry per player and level. Safe to run more
// than once: rows that already exist are left alone.
const BACKFILL_LEVELS_SQL = `
  INSERT INTO "LevelUp" ("userId", "level", "reachedAt", "secondsSinceSignup")
  SELECT a."userId", m.level, MIN(a."createdAt"),
         GREATEST(0, EXTRACT(EPOCH FROM (MIN(a."createdAt") - u."createdAt")))::int
  FROM "ActivityLog" a
  JOIN "User" u ON u.id = a."userId"
  CROSS JOIN LATERAL (SELECT (substring(a.message from '^Reached Level ([0-9]{1,6})!'))::int AS level) m
  WHERE a.category = 'level' AND a.message ~ '^Reached Level [0-9]{1,6}!'
  GROUP BY a."userId", m.level, u."createdAt"
  ON CONFLICT ("userId", "level") DO NOTHING`;

const n = v => (v == null ? 0 : Number(v));

function registerAnalyticsRoutes(app, { prisma, requireAdmin, h, fail, audit }) {
  const since = () => new Date(Date.now() - ANALYTICS_DAYS * 864e5);
  const sinceDay = () => utcDay(Date.now() - (ANALYTICS_DAYS - 1) * 864e5);

  // ── Leveling ──
  app.get('/api/admin/analytics/leveling', requireAdmin, h(async (req, res) => {
    const [byLevel, current, tracking] = await Promise.all([
      // Time to reach each level. Calendar time uses every LevelUp row.
      // Playtime only counts players who signed up on or after the first day
      // playtime was recorded (otherwise their early play is missing).
      prisma.$queryRaw`
        WITH start AS (SELECT MIN("day") AS d FROM "PlayDay"),
        lv AS (
          SELECT l."level", l."secondsSinceSignup" AS secs,
                 (SELECT COALESCE(SUM(p."seconds"), 0) FROM "PlayDay" p
                   WHERE p."userId" = l."userId" AND p."day" <= l."reachedAt"::date) AS played,
                 COALESCE(u."createdAt"::date >= (SELECT d FROM start), false) AS tracked
          FROM "LevelUp" l JOIN "User" u ON u.id = l."userId"
        )
        SELECT "level",
               COUNT(*)::int AS players,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY secs)::float8 AS med_secs,
               AVG(secs)::float8 AS avg_secs,
               COUNT(*) FILTER (WHERE tracked)::int AS tracked,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY played) FILTER (WHERE tracked)::float8 AS med_play,
               AVG(played) FILTER (WHERE tracked)::float8 AS avg_play
        FROM lv GROUP BY "level" ORDER BY "level"`,
      prisma.$queryRaw`SELECT "level", COUNT(*)::int AS players FROM "Stats" GROUP BY "level" ORDER BY "level"`,
      prisma.$queryRaw`SELECT to_char(MIN("day"), 'YYYY-MM-DD') AS d FROM "PlayDay"`,
    ]);
    res.json({
      byLevel: byLevel.map(r => ({
        level: r.level, players: r.players, tracked: r.tracked,
        medDays: r.med_secs == null ? null : r.med_secs / 86400,
        avgDays: r.avg_secs == null ? null : r.avg_secs / 86400,
        medPlayHours: r.med_play == null ? null : r.med_play / 3600,
        avgPlayHours: r.avg_play == null ? null : r.avg_play / 3600,
      })),
      current,
      playtimeSince: tracking[0]?.d || null,
    });
  }));

  // ── Gold ──
  app.get('/api/admin/analytics/gold', requireAdmin, h(async (req, res) => {
    const from = since();
    const [held, vaults, daily, perHour, totalPlay, ledgerStart] = await Promise.all([
      prisma.$queryRaw`SELECT COALESCE(SUM("gold"), 0)::bigint AS g FROM "Stats"`,
      prisma.$queryRaw`SELECT COALESCE(SUM("gold"), 0)::bigint AS g FROM "House"`,
      prisma.$queryRaw`
        SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS day, "source",
               COALESCE(SUM("amount") FILTER (WHERE "amount" > 0), 0)::bigint AS gained,
               COALESCE(-SUM("amount") FILTER (WHERE "amount" < 0), 0)::bigint AS lost,
               COUNT(*)::int AS events
        FROM "GoldLedger" WHERE "createdAt" >= ${from}
        GROUP BY 1, 2 ORDER BY 1, 2`,
      // Gold earned per source, with the playtime of the players who earned it.
      prisma.$queryRaw`
        WITH g AS (
          SELECT "source", "userId", SUM("amount") AS amt, COUNT(*) AS events
          FROM "GoldLedger" WHERE "createdAt" >= ${from}
          GROUP BY 1, 2
        ),
        p AS (
          SELECT "userId", SUM("seconds") AS secs FROM "PlayDay"
          WHERE "day" >= ${sinceDay()}::date GROUP BY 1
        )
        SELECT g."source", SUM(g.amt)::bigint AS gold, SUM(g.events)::int AS events,
               COUNT(*)::int AS players, COALESCE(SUM(p.secs), 0)::bigint AS their_secs
        FROM g LEFT JOIN p ON p."userId" = g."userId"
        GROUP BY g."source"`,
      prisma.$queryRaw`SELECT COALESCE(SUM("seconds"), 0)::bigint AS s FROM "PlayDay" WHERE "day" >= ${sinceDay()}::date`,
      prisma.$queryRaw`SELECT MIN("createdAt") AS t FROM "GoldLedger"`,
    ]);
    const allSecs = n(totalPlay[0]?.s);
    res.json({
      days: ANALYTICS_DAYS,
      playerGold: n(held[0]?.g),
      houseGold: n(vaults[0]?.g),
      ledgerSince: ledgerStart[0]?.t || null,
      sources: GOLD_SOURCES,
      daily: daily.map(r => ({ day: r.day, source: r.source, gained: n(r.gained), lost: n(r.lost), events: r.events })),
      bySource: perHour.map(r => {
        const gold = n(r.gold), their = n(r.their_secs);
        return {
          source: r.source, gold, events: r.events, players: r.players,
          perHourAll: allSecs ? gold / (allSecs / 3600) : null,
          perHourEarners: their ? gold / (their / 3600) : null,
        };
      }).sort((a, b) => Math.abs(b.gold) - Math.abs(a.gold)),
      playHours: allSecs / 3600,
    });
  }));

  // ── Playtime ──
  app.get('/api/admin/analytics/playtime', requireAdmin, h(async (req, res) => {
    const d0 = sinceDay();
    const [daily, totals, top] = await Promise.all([
      prisma.$queryRaw`
        SELECT to_char("day", 'YYYY-MM-DD') AS day, COUNT(*)::int AS players, SUM("seconds")::bigint AS secs
        FROM "PlayDay" WHERE "day" >= ${d0}::date GROUP BY "day" ORDER BY "day"`,
      prisma.$queryRaw`
        SELECT COUNT(DISTINCT "userId")::int AS players, COUNT(*)::int AS player_days,
               COALESCE(SUM("seconds"), 0)::bigint AS secs
        FROM "PlayDay" WHERE "day" >= ${d0}::date`,
      prisma.$queryRaw`
        SELECT p."userId" AS id, COALESCE(u."characterName", u.username) AS name, s."level",
               SUM(p."seconds")::bigint AS secs, COUNT(*)::int AS days
        FROM "PlayDay" p JOIN "User" u ON u.id = p."userId" LEFT JOIN "Stats" s ON s."userId" = p."userId"
        WHERE p."day" >= ${d0}::date
        GROUP BY p."userId", u."characterName", u.username, s."level"
        ORDER BY secs DESC LIMIT 20`,
    ]);
    const t = totals[0] || {};
    res.json({
      days: ANALYTICS_DAYS,
      daily: daily.map(r => ({ day: r.day, players: r.players, minutes: n(r.secs) / 60 })),
      players: t.players || 0,
      playerDays: t.player_days || 0,
      totalMinutes: n(t.secs) / 60,
      top: top.map(r => ({ id: r.id, name: r.name, level: r.level, minutes: n(r.secs) / 60, days: r.days })),
    });
  }));

  // ── Retention ──
  // Cohort = the week (Monday, UTC) a player signed up. "Came back after N
  // days" = the player's latest sign of life is at least N days after signup.
  // Latest sign of life = the newest of User.lastSeenAt, their newest login in
  // LoginEvent, and their newest PlayDay day.
  app.get('/api/admin/analytics/retention', requireAdmin, h(async (req, res) => {
    const from = new Date(Date.now() - 26 * 7 * 864e5);
    const now = new Date();
    const rows = await prisma.$queryRaw`
      WITH u AS (
        SELECT x.id, x."createdAt" AS c,
               GREATEST(
                 x."lastSeenAt",
                 (SELECT MAX(e."createdAt") FROM "LoginEvent" e WHERE e."userId" = x.id AND e.type = 'login'),
                 (SELECT MAX(p."day")::timestamp FROM "PlayDay" p WHERE p."userId" = x.id)
               ) AS last
        FROM "User" x WHERE x."createdAt" >= ${from}
      )
      SELECT to_char(date_trunc('week', c), 'YYYY-MM-DD') AS week, COUNT(*)::int AS signups,
             COUNT(*) FILTER (WHERE c + interval '1 day'  <= ${now})::int AS e1,
             COUNT(*) FILTER (WHERE c + interval '1 day'  <= ${now} AND last >= c + interval '1 day')::int AS r1,
             COUNT(*) FILTER (WHERE c + interval '7 days' <= ${now})::int AS e7,
             COUNT(*) FILTER (WHERE c + interval '7 days' <= ${now} AND last >= c + interval '7 days')::int AS r7,
             COUNT(*) FILTER (WHERE c + interval '30 days' <= ${now})::int AS e30,
             COUNT(*) FILTER (WHERE c + interval '30 days' <= ${now} AND last >= c + interval '30 days')::int AS r30
      FROM u GROUP BY 1 ORDER BY 1 DESC`;
    res.json({ cohorts: rows });
  }));

  // ── Market prep: what players sell to and buy from the General Store ──
  app.get('/api/admin/analytics/items', requireAdmin, h(async (req, res) => {
    const from = since();
    const rows = await prisma.$queryRaw`
      WITH s AS (
        SELECT "source", "userId", "amount",
               CASE WHEN "ref" ~ '^item:[0-9]{1,9}:[0-9]{1,9}(:|$)' THEN split_part("ref", ':', 2)::int END AS item_id,
               CASE WHEN "ref" ~ '^item:[0-9]{1,9}:[0-9]{1,9}(:|$)' THEN split_part("ref", ':', 3)::int END AS qty
        FROM "GoldLedger"
        WHERE "source" IN ('sell_vendor', 'shop_buy') AND "createdAt" >= ${from}
      )
      SELECT s."source", s.item_id AS "itemId", i.name, i.type, i."basePrice",
             COUNT(*)::int AS sales, SUM(s.qty)::bigint AS qty,
             SUM(ABS(s."amount"))::bigint AS gold, COUNT(DISTINCT s."userId")::int AS players
      FROM s LEFT JOIN "Item" i ON i.id = s.item_id
      WHERE s.item_id IS NOT NULL
      GROUP BY s."source", s.item_id, i.name, i.type, i."basePrice"
      ORDER BY gold DESC`;
    const map = r => ({ itemId: r.itemId, name: r.name || ('#' + r.itemId), type: r.type, basePrice: r.basePrice,
      sales: r.sales, qty: n(r.qty), gold: n(r.gold), players: r.players });
    res.json({
      days: ANALYTICS_DAYS,
      sold: rows.filter(r => r.source === 'sell_vendor').map(map),
      bought: rows.filter(r => r.source === 'shop_buy').map(map),
    });
  }));

  // ── One player ──
  app.get('/api/admin/analytics/player/:id', requireAdmin, h(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) throw fail(400, 'Bad player id');
    const [levels, days, sums] = await Promise.all([
      prisma.$queryRaw`
        SELECT "level", "reachedAt", "secondsSinceSignup" FROM "LevelUp"
        WHERE "userId" = ${id} ORDER BY "level"`,
      prisma.$queryRaw`
        SELECT to_char("day", 'YYYY-MM-DD') AS day, "seconds" FROM "PlayDay"
        WHERE "userId" = ${id} AND "day" >= ${sinceDay()}::date ORDER BY "day"`,
      prisma.$queryRaw`
        SELECT "source", SUM("amount")::bigint AS gold, COUNT(*)::int AS events
        FROM "GoldLedger" WHERE "userId" = ${id} AND "houseId" IS NULL GROUP BY "source" ORDER BY 2 DESC`,
    ]);
    const total = await prisma.$queryRaw`SELECT COALESCE(SUM("seconds"), 0)::bigint AS s FROM "PlayDay" WHERE "userId" = ${id}`;
    res.json({
      levels,
      days: days.map(d => ({ day: d.day, minutes: d.seconds / 60 })),
      totalMinutes: n(total[0]?.s) / 60,
      goldBySource: sums.map(s => ({ source: s.source, gold: n(s.gold), events: s.events })),
    });
  }));

  app.get('/api/admin/analytics/player/:id/ledger', requireAdmin, h(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) throw fail(400, 'Bad player id');
    const pageSize = 50;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const offset = (page - 1) * pageSize;
    const [count, rows] = await Promise.all([
      prisma.$queryRaw`SELECT COUNT(*)::int AS c FROM "GoldLedger" WHERE "userId" = ${id}`,
      prisma.$queryRaw`
        SELECT id, "houseId", "amount", "source", "ref", "balanceAfter", "createdAt" FROM "GoldLedger"
        WHERE "userId" = ${id} ORDER BY "createdAt" DESC, id DESC LIMIT ${pageSize} OFFSET ${offset}`,
    ]);
    res.json({ total: count[0]?.c || 0, page, pageSize, entries: rows });
  }));

  // ── One-time level history backfill ──
  app.post('/api/admin/analytics/backfill-levels', requireAdmin, h(async (req, res) => {
    const added = await prisma.$executeRawUnsafe(BACKFILL_LEVELS_SQL);
    await audit(req, 'backfill_level_history', null, { rowsAdded: Number(added) || 0 });
    res.json({ ok: true, added: Number(added) || 0 });
  }));
}

module.exports = {
  GOLD_SOURCES,
  GOLD_LEDGER_KEEP_DAYS,
  PLAY_DAY_KEEP_DAYS,
  PLAYTIME_GAP_MS,
  PLAYTIME_CAP_SECONDS,
  BACKFILL_LEVELS_SQL,
  recordGold,
  recordHouseGold,
  recordLevelUp,
  recordPlaytime,
  playtimeSeconds,
  utcDay,
  pruneAnalytics,
  registerAnalyticsRoutes,
};
