-- The newest DM MatchTime sent a number, by phone (review of 40faf6e8, 10 Dec
-- 2026): `src/lib/pool/guest-invite-reply.ts` (newestOtherDm) reads
-- "PlatformJob" and "BotJob" by phone, newest "sentAt" first, on the DMs of
-- a player with a club invitation question out (the guest's, or the pool's
-- after-game question and its daily reminder). Neither table had an index
-- on phone. Two plain indexes, named as Prisma names them (schema.prisma
-- @@index([phone, sentAt]) on both models).
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261210150000_dm_phone_sent_at_indexes/migration.sql
--
-- Safe in either order with the code: without it the reads are just slower.
-- The tables are small; a plain CREATE INDEX is fine.

CREATE INDEX IF NOT EXISTS "PlatformJob_phone_sentAt_idx" ON "PlatformJob"("phone", "sentAt");
CREATE INDEX IF NOT EXISTS "BotJob_phone_sentAt_idx" ON "BotJob"("phone", "sentAt");
