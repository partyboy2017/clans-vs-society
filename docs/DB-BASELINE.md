# Database baseline (D-006, option A) — owner runbook

**Short version:** after this branch is merged, the game's database history
starts from one "baseline" file instead of 13 old ones. The live database
already has everything in that file, so you tell Prisma "this one is already
done" with **one command**, run **once**, **before** you merge this branch.
No game data is changed.

---

## Why this is needed

`prisma/migrations` is the list of steps that builds the game's database.
Railway runs those steps on every deploy (`npx prisma migrate deploy`).

The old list was broken. Some tables and columns (CombatSession, ActivityLog,
Stats.hasWagon, Stats.lastEnergyAt, Stats.lastRaid…At, Item.icon) were added
to the live database by hand and never written down as steps, and one step
(`add_wagon_tier`) used a column that no earlier step creates. So a brand new
database (a test server, CI, a second environment) could not be built from
the list. The live database was fine only because it had been patched by hand.

This branch replaces the 13 old steps with one file,
`prisma/migrations/0_init/migration.sql`, that builds the whole database as
it is today. The two newest steps (`20261208000000_add_last_rest_at` and
`20261208010000_add_combat_used_skills`) are kept as they are, after it.

| Folder in `prisma/migrations` | What it does |
|---|---|
| `0_init` | Everything the live database already has (new) |
| `20261208000000_add_last_rest_at` | Rest cooldown column (from `fix/rest-raid-cooldowns`) |
| `20261208010000_add_combat_used_skills` | Skills-used-per-fight column (from `feature/combat-skills`) |

**What happens to the old steps?** Their folders are deleted from the code
(they stay in git history). The live database keeps its record of them in its
`_prisma_migrations` table; Prisma simply ignores records that have no folder
any more. Nothing is deleted from the database.

**Why the one command?** Without it, Prisma would see `0_init` as "not done
yet" and try to create all the tables again on the live database. That fails
straight away ("relation "User" already exists"), so nothing breaks, but the
deploy fails. The command records `0_init` as done without running it. This is
Prisma's official "baselining" procedure:
https://www.prisma.io/docs/orm/prisma-migrate/workflows/baselining

---

## Order of merging

1. `fix/rest-raid-cooldowns` → wait for the Railway deploy to finish (green).
2. `feature/combat-skills` → wait for green.
3. `feature/class-perks` → wait for green.
4. Run the steps below (backup, check, **the command**).
5. Merge `chore/db-baseline` → wait for green, then verify.

(If steps 1–3 happen in a different order, or after step 4, it is still safe:
the two December steps are kept after the baseline and run whenever they are
missing. This was tested.)

---

## What you need

- A computer with **git** and **Node.js** (the same you use for the project).
- The live database address: Railway → your project → the **Postgres**
  service → **Variables** tab → copy the value of **`DATABASE_PUBLIC_URL`**
  (it looks like `postgresql://postgres:…@….proxy.rlwy.net:12345/railway`).
  Use the *PUBLIC* one; the plain `DATABASE_URL` only works inside Railway.
  Treat it like a password: do not paste it in chats or commit it.

---

## Step A — Back up the database (2 minutes)

Do at least one of these.

**Option 1 (easiest): Railway backup.** Railway → Postgres service →
**Backups** tab → create a backup now (manual backup). Wait until it shows in
the list with today's date. (Manual backups are limited to half of the
volume's size; this game's database is small.)

**Option 2: a backup file on your computer** (needs PostgreSQL's `pg_dump`
installed — macOS: `brew install libpq`, Ubuntu: `sudo apt install postgresql-client`):

```bash
pg_dump "PASTE_DATABASE_PUBLIC_URL_HERE" --format=custom --no-owner --file=cvs-backup-before-baseline.dump
```

Keep that file until you are sure everything works.

## Step B — Look at the migration records (read-only, 2 minutes)

Run this query on the live database. Either Railway → Postgres service →
**Data** tab → open the `_prisma_migrations` table, or with `psql`
(`railway connect Postgres` opens it for you), run:

```sql
SELECT migration_name, finished_at, rolled_back_at
FROM "_prisma_migrations"
ORDER BY started_at;
```

**What you should see** (after the three feature branches are deployed):
15 rows, from `20260626234114_init` down to
`20261208010000_add_combat_used_skills`, each with a date in `finished_at`.

- A row that has a date in `rolled_back_at` is fine (an old failed attempt
  that was cleaned up). Ignore it.
- **STOP** if any row has **both** `finished_at` and `rolled_back_at` empty.
  That is a failed migration. Deploys would already be failing with error
  `P3009`. Do not continue; ask the developer.
- **STOP** if a row named `0_init` is already there (the command was already
  run — skip to Step D).

## Step C — THE command (once)

In a terminal:

```bash
git clone https://github.com/partyboy2017/clans-vs-society.git cvs-baseline   # or use your existing copy
cd cvs-baseline
git fetch origin
git checkout chore/db-baseline
npm ci
```

Then the one command. It must be run **from this branch** (it needs the
folder `prisma/migrations/0_init`).

macOS / Linux:

```bash
DATABASE_URL="PASTE_DATABASE_PUBLIC_URL_HERE" npx prisma migrate resolve --applied 0_init
```

Windows (PowerShell):

```powershell
$env:DATABASE_URL = "PASTE_DATABASE_PUBLIC_URL_HERE"; npx prisma migrate resolve --applied 0_init
```

**What you should see:** a line naming the database host (check it says
`…rlwy.net`, i.e. Railway, not `localhost`), then:

```
Migration 0_init marked as applied.
```

That is all it does: it adds **one row** to `_prisma_migrations`. It does not
create, change or delete any table or any game data. The game that is running
right now ignores that row, so there is no rush to merge afterwards.

If it says `P3008 … already recorded as applied`, it was already done — fine.

## Step D — Merge and verify

1. Merge `chore/db-baseline` into `main`.
2. Railway → the game service → the new deployment → **Build logs**. Near the
   end you should see:
   ```
   3 migrations found in prisma/migrations
   No pending migrations to apply.
   ```
3. Open the game, log in, check your character, inventory and the market.
4. Optional: run the Step B query again. You should see one extra row,
   `0_init`, with a date in `finished_at`.
5. Optional, from the branch folder of Step C:
   ```bash
   DATABASE_URL="PASTE_DATABASE_PUBLIC_URL_HERE" npx prisma migrate status
   ```
   should end with `Database schema is up to date!`

## If you forgot Step C and merged first

Nothing breaks. The Railway build fails with
`ERROR: relation "User" already exists` (and later `P3009`), and Railway keeps
the previous version of the game running. The failed attempt changed nothing
(it stops at the very first statement). Fix: run Step C's command — the
**same** command — then in Railway click **Redeploy** on the failed
deployment. (Tested: the command also clears the failed record.)

## How to roll back

- **Before merging** (after Step C): nothing to undo; the running game ignores
  the new row. If you want to drop the baseline plan completely, remove the
  row with:
  ```sql
  DELETE FROM "_prisma_migrations" WHERE migration_name = '0_init';
  ```
- **After merging**, if anything looks wrong: on GitHub, **Revert** the merge
  of `chore/db-baseline` and merge the revert. Railway redeploys the old code;
  its migration check finds everything already done ("No pending migrations to
  apply"). No database action needed. (Tested.)
- **Last resort**, only if data were actually damaged (this change cannot do
  that, but just in case): Railway → Postgres → Backups → the backup from
  Step A → **Restore**, then click **Details** / **Deploy** at the top of the
  project canvas. Or with the file from Option 2:
  `pg_restore --clean --no-owner --dbname="PASTE_DATABASE_PUBLIC_URL_HERE" cvs-backup-before-baseline.dump`.

---

## Optional extra check (read-only)

This compares the live database with `schema.prisma` and only prints the
differences; it changes nothing. From the branch folder of Step C:

```bash
DATABASE_URL="PASTE_DATABASE_PUBLIC_URL_HERE" npx prisma migrate diff --from-url "PASTE_DATABASE_PUBLIC_URL_HERE" --to-schema-datamodel prisma/schema.prisma
```

Expected: only `[-] Removed tables - session`. That table holds login
sessions and is managed by the login library, not Prisma — it is correct
that it is there. Anything else (for example "Changed the `Stats` table …
default") does not block this runbook; send the output to the developer.

## Fallback if you cannot run Node.js locally

The command in Step C only inserts this one row. The same thing as SQL (for
the Railway Data tab query box or `psql`), valid for `0_init` exactly as
committed in this branch:

```sql
INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
VALUES (gen_random_uuid()::text,
        '6bd9eaa6fb9a6dae4caf44f32bd415889a8be52fbbe0ef070044aa6fa0be19c6',
        '0_init', now(), now(), 0);
```

(The long value is the SHA-256 of `prisma/migrations/0_init/migration.sql`.)

---

## For developers, from now on

- Change the database only by editing `schema.prisma` **and** adding a
  migration: `npx prisma migrate dev --name what-changed` against a local
  database. Never `prisma db push` and never hand-written SQL against
  production.
- CI now builds its database with `prisma migrate deploy` and fails if the
  result differs from `schema.prisma` (`prisma migrate diff --exit-code`), so
  a forgotten migration is caught before it reaches Railway.
- Never edit or rename a migration folder once it has been deployed.
- `prisma/dev.db` (an old SQLite file) and `add-icon-column.sql` (a hand
  patch, now part of `0_init`) were removed.
