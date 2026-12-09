-- The daily reminder to a player asked to join a club's group who has not
-- answered (T562, Kemal 9 Dec 2026): every 24 hours from the moment the ask
-- went, at most 7, then nothing. Only the pool's after-game question and the
-- organiser's Invite to club ('after-game', 'organiser'); a guest's question
-- ('guest-after-game') is asked again after his next game instead.
-- Two NEW columns on "ClubInvitation":
--   "remindersSent"   how many reminders went (0 to 7), the compare-and-set
--                     of each reminder, in the same transaction as its DM;
--   "lastRemindedAt"  when the last one was queued (the next one waits at
--                     least 23 hours after it).
-- Code: src/lib/pool/club-invitation.ts (remindUnanswered) and
-- src/lib/pool/club-invitation-rules.ts (inviteReminderDue).
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261209120000_club_invite_reminder/migration.sql
--
-- APPLY BEFORE DEPLOYING THE CODE. Only the reminder sweep reads or writes
-- these columns (every other read of "ClubInvitation" selects its columns),
-- and it runs in its own try: deployed first, it logs "reminders failed"
-- on every poll and sends nothing until this is applied. Nothing else
-- breaks.
--
-- WHAT APPLYING THIS DOES TO A LIVE DATABASE
-- ------------------------------------------
-- Strictly additive. One NOT NULL column with a constant default (a
-- catalogue change only on Postgres 11+, no table rewrite) and one nullable
-- column with no default. Every existing row reads 0 and NULL. No table,
-- constraint or row is added, changed or removed.
--
-- Existing open, unanswered invitations whose ask went within the last 8
-- days become eligible on the first sweep: each gets ONE reminder, then
-- one a day until 8 days after its ask (so fewer than 7 for an older ask).
-- An ask older than 8 days is never reminded.
--
-- IDEMPOTENT: each column is added only if missing. ONE transaction; SET
-- LOCAL only (no session-level SET, the 2026-09-29 pooler incident). If the
-- lock times out nothing changed; run it again.
--
-- Verify after applying (expect two rows):
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'ClubInvitation' AND column_name IN ('remindersSent', 'lastRemindedAt');
--
-- Rolling back (deploy the code without the reminder first):
--   ALTER TABLE "ClubInvitation" DROP COLUMN IF EXISTS "lastRemindedAt";
--   ALTER TABLE "ClubInvitation" DROP COLUMN IF EXISTS "remindersSent";

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "ClubInvitation" ADD COLUMN IF NOT EXISTS "remindersSent" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ClubInvitation" ADD COLUMN IF NOT EXISTS "lastRemindedAt" TIMESTAMP(3);

COMMIT;
