/**
 * A GUEST WHO IS IN TAKES A DROPPED PLAYER'S TEAM SLOT (review of 8238395b,
 * item 1). Runs under tsx against the e2e database (the libs import the
 * Prisma client, which Playwright's transpiler cannot load); invoked by
 * e2e/api/guest-slot-fill.spec.ts. Free: no model calls.
 *
 * Teams made (Red: A, B; Yellow: C, D), then D drops. A guest placed
 * through `placeGuestOnMatch` (here the organiser's guest, the same writer
 * the pool, a friend link and a partner guest share) must take D's
 * TeamAssignment row in place, so the join notice reads him as seated
 * (`joinerVerdict(...).onNoTeam === false`). A second guest, with no slot
 * left, is confirmed on no team and the verdict says so.
 */
import assert from "node:assert/strict";
import { assertSafeTestDbUrl, E2E_DB_URL } from "./env";
import { ACTIVITY_ID, ORG_ID, U } from "./constants";

async function main() {
  const url = process.env.MT_E2E_DATABASE_URL ?? E2E_DB_URL;
  assertSafeTestDbUrl(url);
  process.env.DATABASE_URL = url;
  const { db } = await import("@/lib/db");
  const { placeOrganiserGuest } = await import("@/lib/partner-guest");
  const { joinerVerdict } = await import("@/lib/unassigned-joiner");

  const n = Date.now();
  const date = new Date(n + 30 * 3600_000);
  const match = await db.match.create({
    data: { activityId: ACTIVITY_ID, date, maxPlayers: 14, status: "TEAMS_GENERATED", attendanceDeadline: new Date(n + 24 * 3600_000) },
  });
  const mk = (tag: string) =>
    db.user.create({ data: { name: `Slot ${tag}`, email: `slot-${tag}-${n}@e2e-test.invalid`, phoneNumber: `+4477009${String(n).slice(-5)}${tag.charCodeAt(0) % 10}` } });
  const [a, b, c, d, g, h] = await Promise.all(["a", "b", "c", "d", "g", "h"].map(mk));
  try {
    for (const u of [a, b, c, d]) await db.membership.create({ data: { userId: u.id, orgId: ORG_ID, role: "PLAYER" } });
    await db.attendance.createMany({
      data: [
        { matchId: match.id, userId: a.id, status: "CONFIRMED", position: 1 },
        { matchId: match.id, userId: b.id, status: "CONFIRMED", position: 2 },
        { matchId: match.id, userId: c.id, status: "CONFIRMED", position: 3 },
        { matchId: match.id, userId: d.id, status: "DROPPED", position: 4 },
      ],
    });
    // Sheet order is `id: asc`: create one at a time.
    for (const [u, team] of [[a, "RED"], [b, "RED"], [c, "YELLOW"], [d, "YELLOW"]] as const) {
      await db.teamAssignment.create({ data: { matchId: match.id, userId: u.id, team } });
    }
    const dSlot = await db.teamAssignment.findFirstOrThrow({ where: { matchId: match.id, userId: d.id } });

    const first = await placeOrganiserGuest({ userId: g.id, orgId: ORG_ID, matchId: match.id, benchPickMode: null, organiserUserId: U.admin, sourceRef: `slot-${n}-g` });
    assert.equal(first.kind, "in", `first guest placed: ${first.kind}`);
    const seated = await db.teamAssignment.findUnique({ where: { id: dSlot.id } });
    assert.equal(seated?.userId, g.id, "the guest took D's slot, in place");
    assert.equal(seated?.team, "YELLOW");
    assert.equal(await db.teamAssignment.count({ where: { matchId: match.id } }), 4, "no new seat, the row changed hands");
    assert.equal((await joinerVerdict(db as never, match.id, g.id, new Date())).onNoTeam, false, "seated: no 'not on a team' line");

    const second = await placeOrganiserGuest({ userId: h.id, orgId: ORG_ID, matchId: match.id, benchPickMode: null, organiserUserId: U.admin, sourceRef: `slot-${n}-h` });
    assert.equal(second.kind, "in", `second guest placed: ${second.kind}`);
    assert.equal(await db.teamAssignment.count({ where: { matchId: match.id, userId: h.id } }), 0, "no slot left for the second");
    assert.equal((await joinerVerdict(db as never, match.id, h.id, new Date())).onNoTeam, true, "the second is on no team");
    console.log("OK guest slot fill: the guest took the dropped slot; the next one is on no team");
  } finally {
    const ids = [a, b, c, d, g, h].map((u) => u.id);
    await db.guestPlace.deleteMany({ where: { matchId: match.id } });
    await db.attendanceEvent.deleteMany({ where: { matchId: match.id } }).catch(() => undefined);
    await db.teamAssignment.deleteMany({ where: { matchId: match.id } });
    await db.attendance.deleteMany({ where: { matchId: match.id } });
    await db.sentNotification.deleteMany({ where: { matchId: match.id } }).catch(() => undefined);
    await db.botJob.deleteMany({ where: { matchId: match.id } }).catch(() => undefined);
    await db.match.delete({ where: { id: match.id } }).catch(() => undefined);
    await db.membership.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("GUEST-SLOT-FILL-LIB-TESTS FAILED:", err);
  process.exit(1);
});
