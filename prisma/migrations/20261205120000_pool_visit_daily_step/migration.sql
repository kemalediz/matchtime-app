-- The /play visit breakdown keeps LOADS beside opens (2026-12-05). From 21
-- November dozens of live Facebook posts (link codes fb1, fb2, sng) recorded
-- 0 opens. An open is sent only after a person's tap, touch, key or scroll
-- (src/app/play/funnel-open.ts, since 16 November), so a page that loaded
-- and was left untouched was recorded nowhere, and Vercel Analytics drops
-- the query string. So the page now also says it LOADED, once per tab per
-- link, and each load adds one to its own daily total here, with the same
-- categories as an open (bucket, London day, in-app browser, scanner flag).
-- See src/lib/pool/visit-log-rules.ts.
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261205120000_pool_visit_daily_step/migration.sql
--
-- A LOAD IS NEVER A COUNTER. It goes into "PoolVisitDaily" only, never into
-- "PoolCampaignVisit", so opened, started, sent and confirmed, the owner's
-- codes page and every alert keep their meaning. Every row already here is
-- an open: the new column defaults to 'opened', so each keeps its meaning,
-- and a sum of opens from now on filters "step" = 'opened'.
--
-- APPLY JUST BEFORE THE DEPLOY. The new code adds to this table with the
-- step and the five-column key; the old code with the four-column key. So
-- between this file and the deploy the OLD code's opens are not added to
-- the breakdown (or, the other way round, the NEW code's opens and loads
-- until this file is applied). Each such failure is logged
-- ("[pool-funnel] opened not added to the daily breakdown") and swallowed:
-- the counters and /play are untouched, only those few breakdown rows are
-- missing. Keep the gap short.
--
-- WHAT IS KEPT: nothing new about a visitor. One more value per total, the
-- step, "opened" or "loaded". NO browser family, NO device class, NO
-- interaction type, NO time of day, NO IP address, NO user agent, NO
-- friend's code, no user id, no cookie. Retention unchanged: 90 London days.
--
-- WHAT APPLYING THIS DOES TO A LIVE DATABASE
-- ------------------------------------------
-- 1. ADD COLUMN "step" TEXT NOT NULL DEFAULT 'opened'. A constant default
--    is stored in the catalogue (Postgres 11 and later): no row is
--    rewritten, and every existing row reads as 'opened'.
-- 2. Its CHECK: 'opened' or 'loaded'. Every existing row passes (the
--    default), so the check scans the table once and refuses nothing.
-- 3. The primary key is swapped for one that includes the step, in the
--    same transaction, so no moment is left without a unique key. The
--    table is small (at most 90 days of a few codes and categories), so
--    the new index builds in milliseconds; writers wait for it, they are
--    not refused. lock_timeout 5s: if the lock cannot be had, nothing
--    changes and the file can simply be run again.
-- The day index, the other CHECKs and "PoolCampaignVisit" are untouched.
-- No row is written or deleted.
--
-- IDEMPOTENT: IF NOT EXISTS, constraints dropped and re-added.
-- ONE transaction; SET LOCAL only.
--
-- Verify after applying (expect the column with its default, the key with
-- the step, and the CHECK):
--   SELECT column_default, is_nullable FROM information_schema.columns
--   WHERE table_name = 'PoolVisitDaily' AND column_name = 'step';
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = '"PoolVisitDaily"'::regclass AND conname IN ('PoolVisitDaily_pkey', 'PoolVisitDaily_step_check');
--
-- After the deploy, loads against opens per code and day (read only):
--   BEGIN READ ONLY;
--   SELECT "code", "day", "step", "scanner", sum("count")::int AS n
--   FROM "PoolVisitDaily" WHERE "day" >= current_date - 14
--   GROUP BY 1, 2, 3, 4 ORDER BY 2 DESC, 1, 3, 4;
--   ROLLBACK;
-- READ LOADS AS AN UPPER BOUND ON PEOPLE. Link scanners that run script
-- under an ordinary browser user agent (the 10, 12 and 15 November bursts,
-- src/app/play/funnel-open.ts) load the page too and are NOT flagged as
-- scanners, so a post nobody taps can still show loads with scanner =
-- false. Loads near zero prove nobody arrives; loads well above opens are
-- a sign people arrive and leave, not proof of it.
--
-- OLDER RUNBOOK QUERIES. Query (a) in
-- 20261116120200_pool_visit_daily_backfill sums the table with no step
-- filter; from this migration on, add AND "step" = 'opened' to it, or the
-- loads make the breakdown look far above the opened counters.
--
-- Rolling back (with the old code back): the loads go, the key and the
-- table return to their shape of 2026-11-16, in one transaction:
--   BEGIN;
--   SET LOCAL lock_timeout = '5s';
--   DELETE FROM "PoolVisitDaily" WHERE "step" <> 'opened';
--   ALTER TABLE "PoolVisitDaily" DROP CONSTRAINT "PoolVisitDaily_pkey";
--   ALTER TABLE "PoolVisitDaily" ADD CONSTRAINT "PoolVisitDaily_pkey" PRIMARY KEY ("code", "day", "inApp", "scanner");
--   ALTER TABLE "PoolVisitDaily" DROP CONSTRAINT IF EXISTS "PoolVisitDaily_step_check";
--   ALTER TABLE "PoolVisitDaily" DROP COLUMN "step";
--   COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "PoolVisitDaily" ADD COLUMN IF NOT EXISTS "step" TEXT NOT NULL DEFAULT 'opened';

ALTER TABLE "PoolVisitDaily" DROP CONSTRAINT IF EXISTS "PoolVisitDaily_step_check";
ALTER TABLE "PoolVisitDaily" ADD CONSTRAINT "PoolVisitDaily_step_check"
  CHECK ("step" IN ('opened', 'loaded'));

ALTER TABLE "PoolVisitDaily" DROP CONSTRAINT IF EXISTS "PoolVisitDaily_pkey";
ALTER TABLE "PoolVisitDaily" ADD CONSTRAINT "PoolVisitDaily_pkey" PRIMARY KEY ("code", "day", "step", "inApp", "scanner");

COMMIT;
