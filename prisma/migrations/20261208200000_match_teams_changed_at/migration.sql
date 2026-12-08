-- When a match's team sheet last changed (guest teams DM settle, 8 Dec 2026).
-- Stamped by triggers on TeamAssignment so every writer is covered (the
-- generator, swaps, slot fills, HQ changes, raw SQL), not only Prisma calls.
ALTER TABLE "Match" ADD COLUMN "teamsChangedAt" TIMESTAMP(3);

-- Statement-level, with transition tables: one UPDATE per statement for each
-- match touched, so a createMany of 14 rows stamps its match once, not 14
-- times. Prisma stores DateTime as UTC in a timestamp without time zone, so
-- the stamp is UTC whatever the session's time zone. A match being deleted
-- (its assignments cascade) is simply not found by the UPDATE.
CREATE OR REPLACE FUNCTION team_assignment_touch_match()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE "Match" SET "teamsChangedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "id" IN (SELECT DISTINCT "matchId" FROM ta_new);
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE "Match" SET "teamsChangedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "id" IN (SELECT DISTINCT "matchId" FROM ta_old);
  ELSE
    UPDATE "Match" SET "teamsChangedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "id" IN (SELECT "matchId" FROM ta_new UNION SELECT "matchId" FROM ta_old);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS team_assignment_touch_match_ins ON "TeamAssignment";
CREATE TRIGGER team_assignment_touch_match_ins
  AFTER INSERT ON "TeamAssignment"
  REFERENCING NEW TABLE AS ta_new
  FOR EACH STATEMENT EXECUTE FUNCTION team_assignment_touch_match();

DROP TRIGGER IF EXISTS team_assignment_touch_match_upd ON "TeamAssignment";
CREATE TRIGGER team_assignment_touch_match_upd
  AFTER UPDATE ON "TeamAssignment"
  REFERENCING OLD TABLE AS ta_old NEW TABLE AS ta_new
  FOR EACH STATEMENT EXECUTE FUNCTION team_assignment_touch_match();

DROP TRIGGER IF EXISTS team_assignment_touch_match_del ON "TeamAssignment";
CREATE TRIGGER team_assignment_touch_match_del
  AFTER DELETE ON "TeamAssignment"
  REFERENCING OLD TABLE AS ta_old
  FOR EACH STATEMENT EXECUTE FUNCTION team_assignment_touch_match();
