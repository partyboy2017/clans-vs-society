// Store purchase limits (owner decision D-038).
//
// A lord can buy at most STORE_LIMIT_PER_ITEM of each store item over any
// rolling 24 hours. The limit covers everything the stores sell: the General
// Store in Aurelia and every city's local shop (they all buy through
// POST /api/shop/buy, and they share one count per item). The player market is
// not a store and has no limit.
//
// Each purchase writes one StorePurchase row in the same transaction as the
// gold and the goods. The check locks the lord's Stats row first (SELECT …
// FOR UPDATE), so parallel purchases by the same lord run one after another
// and can't buy past the limit together.
//
// Exports:
//   STORE_LIMIT_PER_ITEM, STORE_LIMIT_OVERRIDES, STORE_LIMIT_WINDOW_MS
//   storeLimitFor(item)                        — the limit for one item
//   storeAllowances(db, userId, items, now?)   — { [itemId]: { limit, used, remaining, resetsInMs } }
//   reserveStorePurchase(tx, userId, item, qty, now?) — check + record, inside the buy transaction
//   storeLimitMessage(item, info)              — the refusal text
//   pruneStorePurchases(prisma)                — retention, run by the hourly job

const STORE_LIMIT_PER_ITEM  = 99;
// Per-item limits by item name, for tightening (or loosening) one item later,
// e.g. { 'Scroll of Wisdom': 20 }. Items not listed use STORE_LIMIT_PER_ITEM.
const STORE_LIMIT_OVERRIDES = {};
const STORE_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const STORE_PURCHASE_KEEP_DAYS = 2;

function storeLimitFor(item) {
  const o = item && Object.prototype.hasOwnProperty.call(STORE_LIMIT_OVERRIDES, item.name)
    ? STORE_LIMIT_OVERRIDES[item.name] : undefined;
  return Number.isInteger(o) && o >= 0 ? o : STORE_LIMIT_PER_ITEM;
}

// From one item's purchases inside the window (oldest first): how many are
// left now, and how long until the next unit frees up (0 when none are used).
function allowanceFrom(limit, rows, nowMs) {
  const used = rows.reduce((s, r) => s + Number(r.quantity), 0);
  const remaining = Math.max(0, limit - used);
  let resetsInMs = 0, freesNext = 0;
  if (rows.length) {
    const first = rows[0];
    resetsInMs = Math.max(0, new Date(first.createdAt).getTime() + STORE_LIMIT_WINDOW_MS - nowMs);
    freesNext = Number(first.quantity);
  }
  return { limit, used, remaining, resetsInMs, freesNext };
}

// Allowance for a list of items, for the store pages. One query.
async function storeAllowances(db, userId, items, now = Date.now()) {
  const out = {};
  if (!items.length) return out;
  const since = new Date(now - STORE_LIMIT_WINDOW_MS);
  const ids = items.map(i => i.id);
  const rows = await db.$queryRaw`
    SELECT "itemId", "quantity", "createdAt" FROM "StorePurchase"
    WHERE "userId" = ${userId} AND "createdAt" > ${since} AND "itemId" = ANY(${ids}::int[])
    ORDER BY "createdAt" ASC, "id" ASC`;
  for (const item of items) {
    const a = allowanceFrom(storeLimitFor(item), rows.filter(r => Number(r.itemId) === item.id), now);
    delete a.freesNext;
    out[item.id] = a;
  }
  return out;
}

// Call inside the purchase transaction, before any gold moves. Locks the
// lord's Stats row, counts this item's purchases in the last 24 hours and
// records this one. A purchase that would go past the limit is refused whole
// (nothing is bought): throws { code: 'STORE_LIMIT', limit, remaining,
// resetsInMs, freesNext }, which rolls the transaction back.
async function reserveStorePurchase(tx, userId, item, qty, now = Date.now()) {
  await tx.$queryRaw`SELECT "userId" FROM "Stats" WHERE "userId" = ${userId} FOR UPDATE`;
  const since = new Date(now - STORE_LIMIT_WINDOW_MS);
  const rows = await tx.$queryRaw`
    SELECT "quantity", "createdAt" FROM "StorePurchase"
    WHERE "userId" = ${userId} AND "itemId" = ${item.id} AND "createdAt" > ${since}
    ORDER BY "createdAt" ASC, "id" ASC`;
  const a = allowanceFrom(storeLimitFor(item), rows, now);
  if (qty > a.remaining) throw { code: 'STORE_LIMIT', ...a };
  await tx.$executeRaw`
    INSERT INTO "StorePurchase" ("userId", "itemId", "quantity", "createdAt")
    VALUES (${userId}, ${item.id}, ${qty}, ${new Date(now)})`;
  return { ...a, used: a.used + qty, remaining: a.remaining - qty };
}

// "Energy Draught" → "Energy Draughts", "Scroll of Wisdom" → "Scrolls of Wisdom",
// "Logs" stays "Logs".
function pluralName(name) {
  const s = String(name || 'goods');
  const m = s.match(/^(\S+)( of .*)$/);
  if (m) return pluralName(m[1]) + m[2];
  return /s$/i.test(s) ? s : s + 's';
}

// "5h 12m", "12m", "under a minute".
function formatWait(ms) {
  const mins = Math.ceil(ms / 60000);
  if (mins <= 0) return 'under a minute';
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

function storeLimitMessage(item, info) {
  let msg = `The shopkeeper won't sell you more than ${info.limit} ${pluralName(item.name)} in a day, lord.`;
  if (info.remaining > 0) msg += ` ${info.remaining} left today.`;
  if (info.freesNext > 0) msg += ` ${info.freesNext} more in ${formatWait(info.resetsInMs)}.`;
  return msg;
}

async function pruneStorePurchases(prisma) {
  const cut = new Date(Date.now() - STORE_PURCHASE_KEEP_DAYS * 864e5);
  await prisma.$executeRaw`DELETE FROM "StorePurchase" WHERE "createdAt" < ${cut}`;
}

module.exports = {
  STORE_LIMIT_PER_ITEM, STORE_LIMIT_OVERRIDES, STORE_LIMIT_WINDOW_MS,
  storeLimitFor, storeAllowances, reserveStorePurchase, storeLimitMessage, pruneStorePurchases,
  pluralName, formatWait,
};
