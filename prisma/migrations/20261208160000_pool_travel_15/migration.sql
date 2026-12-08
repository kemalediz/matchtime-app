-- 15 miles as a travel choice (Kemal, 8 Dec 2026 14:17). A pool player's
-- "maxMiles" may now be 1, 3, 5, 10 or 15. A distance he types is still
-- rounded DOWN to a choice (over 15 is 15). Nothing else changes.
-- Code: src/lib/pool/rules.ts POOL_TRAVEL_MILES, details-rules.ts
-- travelMilesFrom, candidates.ts (the area box reaches 15 miles).
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261208160000_pool_travel_15/migration.sql
--
-- APPLY BEFORE DEPLOYING THE CODE. With the code live and this not
-- applied, a player who picks 15 on his page, or says "15 miles" or more on
-- WhatsApp, has the save refused by the old CHECK (the page shows an error;
-- a WhatsApp answer is logged and not saved).
--
-- WHAT APPLYING THIS DOES TO A LIVE DATABASE
-- ------------------------------------------
-- Strictly additive. "PoolProfile_maxMiles_check" is replaced by the same
-- CHECK with one more allowed value. Every existing row (1, 3, 5 or 10)
-- passes it. No table, column or row is added, changed or removed.
--
-- IDEMPOTENT: the constraint is dropped if present and re-added. ONE
-- transaction; SET LOCAL only (no session-level SET, the 2026-09-29 pooler
-- incident). If the lock times out nothing changed; run it again.
--
-- Verify after applying (expect 1, 3, 5, 10, 15):
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'PoolProfile_maxMiles_check';
--
-- Rolling back (only once no row has 15 and the code is reverted):
--   ALTER TABLE "PoolProfile" DROP CONSTRAINT IF EXISTS "PoolProfile_maxMiles_check";
--   ALTER TABLE "PoolProfile" ADD CONSTRAINT "PoolProfile_maxMiles_check" CHECK ("maxMiles" IN (1, 3, 5, 10));

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "PoolProfile" DROP CONSTRAINT IF EXISTS "PoolProfile_maxMiles_check";
ALTER TABLE "PoolProfile" ADD CONSTRAINT "PoolProfile_maxMiles_check"
  CHECK ("maxMiles" IN (1, 3, 5, 10, 15));

COMMIT;
