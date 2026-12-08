/**
 * MATCH.TEAMSCHANGEDAT, STAMPED BY THE TEAMASSIGNMENT TRIGGERS (guest teams
 * DM settle, 8 Dec 2026; migration 20261208200000_match_teams_changed_at).
 * Runs under tsx against the e2e database, never prod; invoked by
 * e2e/api/team-assignment-trigger.spec.ts. Free: no model calls.
 *
 *   (a) a createMany of 14 assignments stamps its match ONCE (one UPDATE of
 *       "Match" in the transaction), and leaves another match alone;
 *   (b) a swap (an update of a row's team) stamps it again;
 *   (c) deleting a match whose assignments cascade-delete succeeds (the
 *       AFTER DELETE trigger meets a match row being deleted);
 *   (d) deleteMany then createMany in one transaction, as a remake does,
 *       works and stamps.
 */
import assert from "node:assert/strict";
import { assertSafeTestDbUrl, E2E_DB_URL } from "./env";
import { ACTIVITY_ID } from "./constants";

async function main() {
  const url = process.env.MT_E2E_DATABASE_URL ?? E2E_DB_URL;
  assertSafeTestDbUrl(url);
  process.env.DATABASE_URL = url;
  const { db } = await import("@/lib/db");

  const n = Date.now();
  const mkMatch = (h: number) =>
    db.match.create({ data: { activityId: ACTIVITY_ID, date: new Date(n + h * 3600_000), maxPlayers: 14, status: "TEAMS_GENERATED", attendanceDeadline: new Date(n + (h - 4) * 3600_000) } });
  const users = await Promise.all(
    Array.from({ length: 14 }, (_, i) => db.user.create({ data: { name: `Trig ${i}`, email: `trig-${i}-${n}@e2e-test.invalid` } })),
  );
  const match = await mkMatch(30);
  const other = await mkMatch(54);
  const sheet = users.map((u, i) => ({ matchId: match.id, userId: u.id, team: (i % 2 === 0 ? "RED" : "YELLOW") as "RED" | "YELLOW" }));
  const stamp = async (id: string) => (await db.match.findUniqueOrThrow({ where: { id }, select: { teamsChangedAt: true } })).teamsChangedAt;
  try {
    assert.equal(await stamp(match.id), null, "a new match has no stamp");

    // (a) createMany of 14: one UPDATE of "Match" in its transaction.
    const matchUpdates = await db.$transaction(async (tx) => {
      await tx.teamAssignment.createMany({ data: sheet });
      const rows = await tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT n_tup_upd AS n FROM pg_stat_xact_user_tables WHERE relname = 'Match'`);
      return Number(rows[0]?.n ?? 0);
    });
    assert.equal(matchUpdates, 1, `createMany of 14 stamped its match once (got ${matchUpdates} updates)`);
    const a = await stamp(match.id);
    assert.ok(a instanceof Date, "createMany stamped the match");
    assert.ok(Math.abs(a.getTime() - Date.now()) < 60_000, `the stamp is now, in UTC (got ${a.toISOString()})`);
    assert.equal(await stamp(other.id), null, "another match is untouched");

    // (b) a swap (update) stamps again.
    await new Promise((r) => setTimeout(r, 50));
    await db.teamAssignment.update({ where: { matchId_userId: { matchId: match.id, userId: users[0].id } }, data: { team: "YELLOW" } });
    const b = await stamp(match.id);
    assert.ok(b && b.getTime() > a.getTime(), "the swap stamped it again");

    // (d) remake: deleteMany then createMany in one transaction.
    await new Promise((r) => setTimeout(r, 50));
    await db.$transaction(async (tx) => {
      await tx.teamAssignment.deleteMany({ where: { matchId: match.id } });
      await tx.teamAssignment.createMany({ data: sheet.map((r) => ({ ...r, team: r.team === "RED" ? ("YELLOW" as const) : ("RED" as const) })) });
    });
    const d = await stamp(match.id);
    assert.ok(d && d.getTime() > b.getTime(), "the remake stamped it");
    assert.equal(await db.teamAssignment.count({ where: { matchId: match.id } }), 14, "the remade sheet is all there");

    // (c) deleting the match cascades its assignments, no trigger error.
    await db.match.delete({ where: { id: match.id } });
    assert.equal(await db.teamAssignment.count({ where: { matchId: match.id } }), 0, "the assignments cascaded");
    assert.equal(await db.match.count({ where: { id: match.id } }), 0, "the match is gone");

    console.log("OK team assignment trigger: createMany stamps once, a swap and a remake stamp, a match delete cascades cleanly");
  } finally {
    await db.teamAssignment.deleteMany({ where: { matchId: { in: [match.id, other.id] } } }).catch(() => undefined);
    await db.match.deleteMany({ where: { id: { in: [match.id, other.id] } } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } }).catch(() => undefined);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("TEAM-ASSIGNMENT-TRIGGER-LIB-TESTS FAILED:", err);
  process.exit(1);
});
