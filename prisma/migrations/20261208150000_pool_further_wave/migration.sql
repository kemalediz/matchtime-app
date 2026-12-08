-- The further wave of a pool round (Kemal, 8 Dec 2026, "option 3"). Once
-- the in-range players have had their chance, a round may offer the game
-- to players the venue is a little beyond the travel limit of (no further
-- than 15 miles), as a question. Those offers are stored with "wave" = 3,
-- so the match page can count them apart. Nothing else changes.
-- Code: src/lib/pool/near-miss.ts, waves.ts furtherWave, round.ts.
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261208150000_pool_further_wave/migration.sql
--
-- APPLY BEFORE SWITCHING POOL_NEAR_MISS_ENABLED ON. The code can be
-- deployed first: with the flag off it never writes wave 3. With the flag
-- on and this not applied, each further offer's insert fails the old CHECK
-- (logged per person, nothing sent).
--
-- WHAT APPLYING THIS DOES TO A LIVE DATABASE
-- ------------------------------------------
-- Strictly additive. "PoolOffer_wave_check" is replaced by the same CHECK
-- with one more allowed value. Every existing row (wave 1 or 2) passes it.
-- No table, column or row is added, changed or removed.
--
-- IDEMPOTENT: the constraint is dropped if present and re-added. ONE
-- transaction; SET LOCAL only (no session-level SET, the 2026-09-29 pooler
-- incident). If the lock times out nothing changed; run it again.
--
-- Verify after applying (expect 1, 2, 3):
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'PoolOffer_wave_check';
--
-- Rolling back (only once no row has wave 3 and the flag is off):
--   ALTER TABLE "PoolOffer" DROP CONSTRAINT IF EXISTS "PoolOffer_wave_check";
--   ALTER TABLE "PoolOffer" ADD CONSTRAINT "PoolOffer_wave_check" CHECK ("wave" IN (1, 2));

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "PoolOffer" DROP CONSTRAINT IF EXISTS "PoolOffer_wave_check";
ALTER TABLE "PoolOffer" ADD CONSTRAINT "PoolOffer_wave_check"
  CHECK ("wave" IN (1, 2, 3));

COMMIT;
