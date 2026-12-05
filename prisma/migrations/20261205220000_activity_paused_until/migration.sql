-- No games until a declared date (2026-12-05, Monday night vets: "@Match
-- Time cancel all games until 11 January"). One nullable DATE on the
-- Activity: the last London day with no games. The range cancel
-- (src/lib/cancel-until.ts) cancels every game of the fixture still to come
-- on or before it, through the single cancel's own core, and the match
-- generator and a monthly club's list opening make no match for a kickoff
-- on or before it. Null is no pause, which every row already here keeps.
--
-- ADDITIVE ONLY: a new nullable column, no default, no backfill. Old code
-- never reads it, so it can be applied before the deploy.
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261205220000_activity_paused_until/migration.sql

ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "pausedUntil" DATE;
