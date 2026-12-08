-- When a match's team sheet last changed (guest teams DM settle, 8 Dec 2026).
-- Stamped by a trigger on TeamAssignment so every writer is covered (the
-- generator, swaps, slot fills, HQ changes, raw SQL), not only Prisma calls.
ALTER TABLE "Match" ADD COLUMN "teamsChangedAt" TIMESTAMP(3);

-- Prisma stores DateTime as UTC in a timestamp without time zone, so the
-- stamp is UTC whatever the session's time zone.
CREATE OR REPLACE FUNCTION team_assignment_touch_match()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE "Match" SET "teamsChangedAt" = (now() AT TIME ZONE 'UTC') WHERE "id" = OLD."matchId";
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE "Match" SET "teamsChangedAt" = (now() AT TIME ZONE 'UTC') WHERE "id" = NEW."matchId";
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS team_assignment_touch_match ON "TeamAssignment";
CREATE TRIGGER team_assignment_touch_match
  AFTER INSERT OR UPDATE OR DELETE ON "TeamAssignment"
  FOR EACH ROW EXECUTE FUNCTION team_assignment_touch_match();
