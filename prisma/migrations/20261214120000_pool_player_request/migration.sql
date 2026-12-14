-- A player-list member's own request for a game, asked of the club first
-- (Kemal, 14 Dec 2026, T606). Someone on the player list who is in no club
-- DMs MatchTime for a game ("can you sign me up?"). If the game's club has
-- an open pool ask for it, he is offered the place at once. If not, the
-- club's organisers are asked first; this table holds that request until
-- they answer or the club's cut-off passes. Approved, the place is offered
-- through a pool ask of its own, "via" = 'player', which sends no waves.
-- Code: src/lib/pool/player-request.ts, dm-games.ts, round.ts.
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261214120000_pool_player_request/migration.sql
--
-- APPLY BEFORE DEPLOYING THE CODE. With the code deployed first, a request
-- to a club that has not asked fails to write (logged, the player gets no
-- reply for that game) and an approval fails the old "via" CHECK.
--
-- WHAT APPLYING THIS DOES TO A LIVE DATABASE
-- ------------------------------------------
-- Strictly additive. One NEW table "PoolPlayerRequest" with three indexes,
-- two CHECKs and three foreign keys (to "Organisation", "Match" and "User",
-- ON DELETE CASCADE). "PoolAsk_via_check" is replaced by the same CHECK
-- with one more allowed value, 'player'; every existing row passes it. No
-- existing row is touched. One new column, "PoolOffer"."viaDm" (BOOLEAN,
-- default false: a constant default, no table rewrite). The one-open-ask-per-match index is
-- re-made to leave out 'player' asks (built on a small table, inside the
-- lock timeout).
--
-- IDEMPOTENT: IF NOT EXISTS everywhere, constraints dropped and re-added;
-- a second run changes nothing. ONE transaction; SET LOCAL only (no
-- session-level SET, the 2026-09-29 pooler incident).
--
-- Verify after applying:
--   SELECT to_regclass('"PoolPlayerRequest"');
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'PoolAsk_via_check';
--
-- Rolling back (only once no ask has via 'player'):
--   DROP TABLE IF EXISTS "PoolPlayerRequest";
--   ALTER TABLE "PoolOffer" DROP COLUMN IF EXISTS "viaDm";
--   DROP INDEX IF EXISTS "PoolAsk_one_open_per_match_club";
--   CREATE UNIQUE INDEX "PoolAsk_one_open_per_match_club" ON "PoolAsk" ("matchId", "orgId") WHERE "status" = 'open';
--   ALTER TABLE "PoolAsk" DROP CONSTRAINT IF EXISTS "PoolAsk_via_check";
--   ALTER TABLE "PoolAsk" ADD CONSTRAINT "PoolAsk_via_check" CHECK ("via" IN ('page', 'notice', 'auto', 'words'));

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "PoolPlayerRequest" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "distanceMiles" DOUBLE PRECISION NOT NULL,
    "wave" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,
    "offerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PoolPlayerRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PoolPlayerRequest_matchId_userId_key" ON "PoolPlayerRequest"("matchId", "userId");
CREATE INDEX IF NOT EXISTS "PoolPlayerRequest_status_createdAt_idx" ON "PoolPlayerRequest"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "PoolPlayerRequest_orgId_status_idx" ON "PoolPlayerRequest"("orgId", "status");

ALTER TABLE "PoolPlayerRequest" DROP CONSTRAINT IF EXISTS "PoolPlayerRequest_orgId_fkey";
ALTER TABLE "PoolPlayerRequest" ADD CONSTRAINT "PoolPlayerRequest_orgId_fkey"
  FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PoolPlayerRequest" DROP CONSTRAINT IF EXISTS "PoolPlayerRequest_matchId_fkey";
ALTER TABLE "PoolPlayerRequest" ADD CONSTRAINT "PoolPlayerRequest_matchId_fkey"
  FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PoolPlayerRequest" DROP CONSTRAINT IF EXISTS "PoolPlayerRequest_userId_fkey";
ALTER TABLE "PoolPlayerRequest" ADD CONSTRAINT "PoolPlayerRequest_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PoolPlayerRequest" DROP CONSTRAINT IF EXISTS "PoolPlayerRequest_status_check";
ALTER TABLE "PoolPlayerRequest" ADD CONSTRAINT "PoolPlayerRequest_status_check"
  CHECK ("status" IN ('pending', 'approved', 'declined', 'expired'));
ALTER TABLE "PoolPlayerRequest" DROP CONSTRAINT IF EXISTS "PoolPlayerRequest_wave_check";
ALTER TABLE "PoolPlayerRequest" ADD CONSTRAINT "PoolPlayerRequest_wave_check"
  CHECK ("wave" IN (1, 3));

-- An offer he asked for himself by DM: never one of the round's waves.
ALTER TABLE "PoolOffer" ADD COLUMN IF NOT EXISTS "viaDm" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "PoolAsk" DROP CONSTRAINT IF EXISTS "PoolAsk_via_check";
ALTER TABLE "PoolAsk" ADD CONSTRAINT "PoolAsk_via_check"
  CHECK ("via" IN ('page', 'notice', 'auto', 'words', 'player'));

-- One open CLUB ask per match and club, as before; a player's own approved
-- request ('player') is a small ask of its own beside it, so an organiser
-- can still ask the pool for the same game. Every existing row is a club
-- ask, so the narrower index holds wherever the old one did.
DROP INDEX IF EXISTS "PoolAsk_one_open_per_match_club";
CREATE UNIQUE INDEX "PoolAsk_one_open_per_match_club"
  ON "PoolAsk" ("matchId", "orgId")
  WHERE "status" = 'open' AND "via" <> 'player';

COMMIT;
