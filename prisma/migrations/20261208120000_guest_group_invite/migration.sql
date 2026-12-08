-- Bringing a guest who played into the club's WhatsApp group (Kemal,
-- 8 Dec 2026). The morning after his game a guest is asked once whether he
-- would like to join; on his yes the organisers are asked; only on both
-- yeses does he get the group's invite link. The state is the pool's own
-- "ClubInvitation" row (asked = "createdAt", his answer = "playerYesAt" or
-- "declinedBy" 'player', the organisers' = "clubYesAt" or "declinedBy"
-- 'club', the link = "linkSentAt"), under a NEW origin, 'guest-after-game'.
-- One NEW nullable column, "handedOverAt": when there was no link to send
-- and his number went to the organisers instead (they add him). Such a row
-- never gets a link later and leaves the link retry.
-- Code: src/lib/pool/guest-group-invite*.ts.
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261208120000_guest_group_invite/migration.sql
--
-- APPLY BEFORE SWITCHING GUEST_GROUP_INVITE_ENABLED ON. The code can be
-- deployed first: with the flag off it writes no row of the new origin and
-- never reads or writes "handedOverAt" (every read of it is behind the flag
-- or on a guest row). With the flag on and this not applied, every
-- question's insert fails the old CHECK (logged, nothing sent).
--
-- WHAT APPLYING THIS DOES TO A LIVE DATABASE
-- ------------------------------------------
-- Strictly additive. "ClubInvitation_origin_check" is replaced by the same
-- CHECK with one more allowed value. Every existing row ('after-game' or
-- 'organiser') passes it. One nullable column with no default is added
-- (a catalogue change only on Postgres 11+, no table rewrite); every
-- existing row reads NULL. No table or row is added, changed or removed.
--
-- IDEMPOTENT: the constraint is dropped if present and re-added; the
-- column is added only if missing. ONE
-- transaction; SET LOCAL only (no session-level SET, the 2026-09-29 pooler
-- incident). If the lock times out nothing changed; run it again.
--
-- Verify after applying (expect the three values, then one row):
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'ClubInvitation_origin_check';
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'ClubInvitation' AND column_name = 'handedOverAt';
--
-- Rolling back (only once no row has the new origin and the flag is off):
--   ALTER TABLE "ClubInvitation" DROP COLUMN IF EXISTS "handedOverAt";
--   ALTER TABLE "ClubInvitation" DROP CONSTRAINT IF EXISTS "ClubInvitation_origin_check";
--   ALTER TABLE "ClubInvitation" ADD CONSTRAINT "ClubInvitation_origin_check"
--     CHECK ("origin" IN ('after-game', 'organiser'));

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "ClubInvitation" DROP CONSTRAINT IF EXISTS "ClubInvitation_origin_check";
ALTER TABLE "ClubInvitation" ADD CONSTRAINT "ClubInvitation_origin_check"
  CHECK ("origin" IN ('after-game', 'organiser', 'guest-after-game'));

ALTER TABLE "ClubInvitation" ADD COLUMN IF NOT EXISTS "handedOverAt" TIMESTAMP(3);

COMMIT;
