/**
 * CONFIRMED AFTER THE TEAMS, ON NO TEAM, through the REAL analyze route
 * against a REAL database (Sutton FC, 8 Dec 2026; review of 8238395b).
 *
 * Teams made at 12 (6 v 6), then more players joined with no dropped slot
 * to take. The list must name them, and the group hears once how an
 * organiser remakes the teams. Item 3 of the review: when the line rides
 * the batch's squad post, the route REBUILDS that post from the database,
 * and the instruction used to be lost there. This proves it survives.
 */
import { test, expect, resetDb } from "../fixtures";
import { createGroup } from "./group";
import { clearExtractorStub, clearRouterStub, otherFacts, selfIn, setExtractorStub, setRouterStub } from "../helpers/stub";

const LIVE = process.env.MT_SIM_LIVE_LLM === "1";

(LIVE ? test.describe.skip : test.describe)("confirmed after the teams, on no team (8 Dec 2026)", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(resetDb);
  test.afterEach(() => {
    clearRouterStub();
    clearExtractorStub();
  });

  const TWELVE = ["owner", "alice", "brian", "pete", "dan", "felix", "greg", "henry", "ivan", "jake", "kyle", "liam"];
  const SHEET = Object.fromEntries(TWELVE.map((k, i) => [k, i < 6 ? "RED" : "YELLOW"])) as Record<string, "RED" | "YELLOW">;
  const REMAKE = "Organisers: tag me with 'remake the teams' to include them.";

  const world = (request: Parameters<typeof createGroup>[0], db: Parameters<typeof createGroup>[1]) =>
    createGroup(request, db, {
      maxPlayers: 14,
      upcomingMatch: { hoursFromNow: 3, deadlineHoursBeforeKickoff: 0 },
      attendance: TWELVE.map((key) => ({ key, status: "CONFIRMED" as const })),
      teams: SHEET,
    });

  test("a player's own IN with no slot: he is told once, on no team, nothing remade", async ({ request, db }) => {
    const g = await world(request, db);
    const res = await g.postBatch([{ player: "mike", body: "in", route: "self_att", facts: selfIn() }]);
    expect((await g.attendanceOf("mike"))?.status).toBe("CONFIRMED");
    expect((await g.teamSheet()).some((s) => s.key === "mike")).toBe(false);
    const said = res.results.map((r) => r.reply ?? "").filter(Boolean);
    expect(said).toEqual(["Mike isn't on a team yet. Organisers: tag me with 'remake the teams' to include them."]);
    expect(res.groupPosts).toEqual([]);
    expect(res.dms).toEqual([]);

    // The same IN again: already confirmed, nothing more said.
    const again = await g.postBatch([{ player: "mike", body: "in again", route: "self_att", facts: selfIn() }]);
    expect(again.results.map((r) => r.reply ?? "").filter(Boolean)).toEqual([]);
  });

  test("an admin adds a player: the rebuilt squad post carries the list line AND the instruction", async ({ request, db }) => {
    const g = await world(request, db);
    const res = await g.postBatch([
      { player: "alice", body: "@Match Time add Noah", tag: true, route: "other_att", facts: otherFacts("Noah", "in") },
    ]);
    expect((await g.attendanceOf("noah"))?.status).toBe("CONFIRMED");
    const said = res.results.map((r) => r.reply ?? "").filter(Boolean);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("⚽ *Teams for");
    expect(said[0]).toContain(`Not on a team yet: Noah North\n${REMAKE}`);
    expect(said[0]).not.toContain("Noah isn't on a team yet");
    expect(said[0]).not.toContain("[SQUAD]");
  });

  test("'what is the list now?' names who is not on a team yet", async ({ request, db }) => {
    const g = await createGroup(request, db, {
      maxPlayers: 14,
      upcomingMatch: { hoursFromNow: 3, deadlineHoursBeforeKickoff: 0 },
      attendance: [...TWELVE, "mike", "noah"].map((key) => ({ key, status: "CONFIRMED" as const })),
      teams: SHEET,
    });
    const Q = "@Match Time what is the list now?";
    setRouterStub({ floor: false, bodies: { [Q]: "question" } });
    setExtractorStub({ bodies: { [Q]: { topic: "squad", personRef: null, statedCount: null } } });
    const res = await g.postBatch([{ player: "alice", body: Q }]);
    const said = res.results.map((r) => r.reply ?? "").join("\n") + res.groupPosts.join("\n");
    expect(said).toContain("⚽ *Teams for");
    expect(said).toContain("Not on a team yet: Mike Moon, Noah North");
    expect(said).not.toContain("remake the teams");
  });
});
