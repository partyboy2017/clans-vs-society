// Carry limits by wagon tier, and the Storehouse in Aurelia (owner decision D-048).
//
// A lord can carry at most carryCapacity(wagonTier) items in their Inventory,
// counted as the total quantity across all inventory rows. Market listings are
// held in the Listing table, not the Inventory, so they don't count. The
// Storehouse (table "StashItem") holds the rest; it can only be used in Aurelia
// (Stats.currentCityId null, not on the road).
//
// When a lord is full they can't take more: loot that doesn't fit is left
// behind, store and market purchases that wouldn't fit are refused, a
// Storehouse withdrawal is capped by free room. Items are never destroyed: a
// lord already over their limit keeps everything and just can't add until they
// are back under it. Items coming back from the market (an expired listing, an
// admin take-down) go to the Inventory as far as they fit and the rest to the
// Storehouse. Admin give-item bypasses the limit and returns a warning.
//
// Every function that adds or moves items locks the lord's Stats row first
// (SELECT … FOR UPDATE), so parallel requests by the same lord run one after
// another: the count can't be passed together and the Storehouse can't be
// duplicated. Raw SQL only, so it runs the same under Prisma and the tests.
//
// Exports:
//   WAGON_CAPACITY, STASH_CAPACITY, carryCapacity(tier), wagonName(tier)
//   carriedCount(db, userId)                 — total items in the Inventory
//   carryStatus(db, userId)                  — { carried, capacity, free, over, wagonTier, wagonName }
//   lockCarry(tx, userId)                    — lock Stats + the same status, inside a transaction
//   giveItems(tx, userId, entries, { mode }) — add items: 'partial' | 'all' | 'force' | 'overflow'
//   depositToStash / withdrawFromStash(tx, userId, itemId, qty)
//   stashContents(db, userId), atHome(stats)
//   carryFullMessage(info), leftBehindLine(left)

// Total items a lord can carry, by wagon tier (0 = on foot, no wagon).
// Each tier holds well over the materials for the next one (see the tests).
const WAGON_CAPACITY = {
  0: 100,   // on foot
  1: 200,   // Basic Wagon
  2: 400,   // Reinforced Wagon
  3: 700,   // Swift Wagon
  4: 1000,  // Royal Caravan
};
const WAGON_NAMES = { 0: 'On foot', 1: 'Basic Wagon', 2: 'Reinforced Wagon', 3: 'Swift Wagon', 4: 'Royal Caravan' };
// Storehouse size limit, total items across every item (D-049 a). Deposits
// that would pass it are refused. Items coming back from the market (mode
// 'overflow') are the one exception: if they fit neither the packs nor the
// Storehouse they still go to the Storehouse, past this limit, because items
// are never destroyed. A lord over the limit can't deposit until back under it.
const STASH_CAPACITY = 1000;

function carryCapacity(tier) {
  const t = Number(tier) || 0;
  if (Object.prototype.hasOwnProperty.call(WAGON_CAPACITY, t)) return WAGON_CAPACITY[t];
  const tiers = Object.keys(WAGON_CAPACITY).map(Number).sort((a, b) => a - b);
  return t > tiers[tiers.length - 1] ? WAGON_CAPACITY[tiers[tiers.length - 1]] : WAGON_CAPACITY[0];
}
const wagonName = tier => WAGON_NAMES[Number(tier) || 0] || `Wagon tier ${tier}`;

async function carriedCount(db, userId) {
  const r = await db.$queryRaw`SELECT COALESCE(SUM("quantity"), 0)::int AS n FROM "Inventory" WHERE "userId" = ${userId}`;
  return Number(r[0]?.n || 0);
}

async function stashCount(db, userId) {
  const r = await db.$queryRaw`SELECT COALESCE(SUM("quantity"), 0)::int AS n FROM "StashItem" WHERE "userId" = ${userId}`;
  return Number(r[0]?.n || 0);
}

function statusFrom(stats, carried) {
  const tier = Number(stats?.wagonTier) || 0;
  const capacity = carryCapacity(tier);
  return {
    carried, capacity, free: Math.max(0, capacity - carried), over: carried > capacity,
    wagonTier: tier, wagonName: wagonName(tier),
  };
}

// For pages (no lock).
async function carryStatus(db, userId) {
  const rows = await db.$queryRaw`SELECT "wagonTier" FROM "Stats" WHERE "userId" = ${userId}`;
  return statusFrom(rows[0], await carriedCount(db, userId));
}

// Inside a transaction: lock the lord's Stats row, then count.
async function lockCarry(tx, userId) {
  const rows = await tx.$queryRaw`
    SELECT "wagonTier", "currentCityId", "travelDestination" FROM "Stats" WHERE "userId" = ${userId} FOR UPDATE`;
  if (!rows[0]) throw { code: 'NO_STATS' };
  const s = statusFrom(rows[0], await carriedCount(tx, userId));
  s.currentCityId = rows[0].currentCityId ?? null;
  s.travelDestination = rows[0].travelDestination ?? null;
  return s;
}

// In Aurelia and not on the road.
const atHome = stats => !!stats && (stats.currentCityId ?? null) === null && !stats.travelDestination;

// Adds qty of an item to the Inventory (no checks; callers hold the lock).
async function putInInventory(tx, userId, itemId, qty) {
  if (qty <= 0) return;
  const rows = await tx.$queryRaw`
    SELECT "id" FROM "Inventory" WHERE "userId" = ${userId} AND "itemId" = ${itemId} ORDER BY "id" ASC LIMIT 1`;
  if (rows[0]) {
    await tx.$executeRaw`UPDATE "Inventory" SET "quantity" = "quantity" + ${qty} WHERE "id" = ${rows[0].id}`;
  } else {
    await tx.$executeRaw`INSERT INTO "Inventory" ("userId", "itemId", "quantity") VALUES (${userId}, ${itemId}, ${qty})`;
  }
}

async function putInStash(tx, userId, itemId, qty) {
  if (qty <= 0) return;
  await tx.$executeRaw`
    INSERT INTO "StashItem" ("userId", "itemId", "quantity") VALUES (${userId}, ${itemId}, ${qty})
    ON CONFLICT ("userId", "itemId") DO UPDATE SET "quantity" = "StashItem"."quantity" + EXCLUDED."quantity"`;
}

// Adds items for a lord, inside the caller's transaction. entries:
// [{ itemId, name, qty }]. Locks the lord's Stats row first. Modes:
//   'partial'  — loot: take what fits, in order; the rest is left behind.
//   'all'      — purchases: all of it fits or throws { code: 'CARRY_FULL', need, ...status }.
//   'force'    — admin: add everything; overBy says how far past the limit.
//   'overflow' — items coming back from the market: what fits goes to the
//                Inventory, the rest to the Storehouse (never destroyed; this
//                may take the Storehouse past STASH_CAPACITY — see above).
// Returns { taken, left, stashed, carried, capacity, free, overBy, ... }.
async function giveItems(tx, userId, entries, { mode = 'partial' } = {}) {
  const st = await lockCarry(tx, userId);
  const list = entries.filter(e => e && e.qty > 0);
  const need = list.reduce((s, e) => s + e.qty, 0);
  if (mode === 'all' && need > st.free) throw { code: 'CARRY_FULL', need, ...st };
  let free = mode === 'force' ? Infinity : st.free;
  const taken = [], left = [], stashed = [];
  for (const e of list) {
    const fit = Math.min(e.qty, free);
    if (fit > 0) { await putInInventory(tx, userId, e.itemId, fit); taken.push({ ...e, qty: fit }); free -= fit; }
    const rest = e.qty - fit;
    if (rest > 0) {
      if (mode === 'overflow') { await putInStash(tx, userId, e.itemId, rest); stashed.push({ ...e, qty: rest }); }
      else left.push({ ...e, qty: rest });
    }
  }
  const carried = st.carried + taken.reduce((s, e) => s + e.qty, 0);
  return {
    ...st, taken, left, stashed, carried,
    free: Math.max(0, st.capacity - carried), over: carried > st.capacity,
    overBy: Math.max(0, carried - st.capacity),
  };
}

// Inventory → Storehouse. Only in Aurelia. Takes across every inventory row of
// the item (oldest first). Throws NOT_HOME, NOT_ENOUGH or STASH_FULL.
async function depositToStash(tx, userId, itemId, qty) {
  const st = await lockCarry(tx, userId);
  if (!atHome(st)) throw { code: 'NOT_HOME' };
  const rows = await tx.$queryRaw`
    SELECT "id", "quantity" FROM "Inventory" WHERE "userId" = ${userId} AND "itemId" = ${itemId}
    ORDER BY "id" ASC FOR UPDATE`;
  const have = rows.reduce((s, r) => s + Number(r.quantity), 0);
  if (have < qty) throw { code: 'NOT_ENOUGH', have };
  if (STASH_CAPACITY !== null) {
    const inStash = await stashCount(tx, userId);
    if (inStash + qty > STASH_CAPACITY) throw { code: 'STASH_FULL', need: qty, stored: inStash, capacity: STASH_CAPACITY, free: Math.max(0, STASH_CAPACITY - inStash) };
  }
  let rest = qty;
  for (const r of rows) {
    if (rest <= 0) break;
    const take = Math.min(rest, Number(r.quantity));
    await tx.$executeRaw`UPDATE "Inventory" SET "quantity" = "quantity" - ${take} WHERE "id" = ${r.id}`;
    rest -= take;
  }
  await tx.$executeRaw`DELETE FROM "Inventory" WHERE "userId" = ${userId} AND "itemId" = ${itemId} AND "quantity" <= 0`;
  await putInStash(tx, userId, itemId, qty);
  return { ...st, carried: st.carried - qty, free: Math.max(0, st.capacity - (st.carried - qty)), over: st.carried - qty > st.capacity };
}

// Storehouse → Inventory. Only in Aurelia, and only as much as the lord has
// room for. Throws NOT_HOME, NOT_ENOUGH or CARRY_FULL (with free).
async function withdrawFromStash(tx, userId, itemId, qty) {
  const st = await lockCarry(tx, userId);
  if (!atHome(st)) throw { code: 'NOT_HOME' };
  const have = await tx.$queryRaw`
    SELECT "quantity" FROM "StashItem" WHERE "userId" = ${userId} AND "itemId" = ${itemId}`;
  if (!have[0] || Number(have[0].quantity) < qty) throw { code: 'NOT_ENOUGH', have: Number(have[0]?.quantity || 0) };
  if (qty > st.free) throw { code: 'CARRY_FULL', need: qty, ...st };
  const n = await tx.$executeRaw`
    UPDATE "StashItem" SET "quantity" = "quantity" - ${qty}
    WHERE "userId" = ${userId} AND "itemId" = ${itemId} AND "quantity" >= ${qty}`;
  if (!n) throw { code: 'NOT_ENOUGH' };
  await tx.$executeRaw`DELETE FROM "StashItem" WHERE "userId" = ${userId} AND "itemId" = ${itemId} AND "quantity" <= 0`;
  await putInInventory(tx, userId, itemId, qty);
  return { ...st, carried: st.carried + qty, free: st.free - qty };
}

async function stashContents(db, userId) {
  const rows = await db.$queryRaw`
    SELECT s."itemId", s."quantity", i."name", i."type", i."icon", i."description", i."basePrice"
    FROM "StashItem" s JOIN "Item" i ON i."id" = s."itemId"
    WHERE s."userId" = ${userId} AND s."quantity" > 0 ORDER BY i."type" ASC, i."name" ASC`;
  return rows.map(r => ({ ...r, itemId: Number(r.itemId), quantity: Number(r.quantity), basePrice: Number(r.basePrice) }));
}

// "The Storehouse has room for 12 more items, lord (988 / 1,000)."
function stashFullMessage(info) {
  const fmt = v => Number(v).toLocaleString('en-US');
  const where = `(${fmt(info.stored)} / ${fmt(info.capacity)})`;
  if (info.stored > info.capacity) return `The Storehouse is over its limit ${where}. Take items out before storing more, lord.`;
  if (!info.free) return `The Storehouse is full ${where}. Take items out before storing more, lord.`;
  return `Not enough room in the Storehouse for ${fmt(info.need)}, lord. Room for ${fmt(info.free)} more ${where}.`;
}

function carryFullMessage(info) {
  const where = info.wagonTier ? `your ${info.wagonName}` : 'your packs (on foot)';
  if (info.over) return `You are carrying ${info.carried} items, over the ${info.capacity} that ${where} can hold. Sell, use or store items first, lord.`;
  if (!info.free) return `You are carrying ${info.carried} / ${info.capacity}. No room left in ${where}, lord.`;
  return `No room for ${info.need} more, lord. You are carrying ${info.carried} / ${info.capacity}; room for ${info.free}.`;
}

// "Left behind (no room): 1x Wolf Pelt, 2x Wolf Fang."
const leftBehindLine = left => left && left.length
  ? `Left behind (no room): ${left.map(d => `${d.qty}x ${d.name}`).join(', ')}.` : '';

module.exports = {
  WAGON_CAPACITY, STASH_CAPACITY, carryCapacity, wagonName,
  carriedCount, stashCount, carryStatus, lockCarry, atHome,
  putInInventory, putInStash, giveItems, depositToStash, withdrawFromStash, stashContents,
  carryFullMessage, stashFullMessage, leftBehindLine,
};
