/**
 * Group-simulator scenario: MAKING THE TEAMS IS AN ORGANISER'S ALONE
 * (T629, Kemal, 15 Dec 2026), stubbed LLM, $0.
 *
 * An organiser is an OWNER or ADMIN of the club (the roster's `isAdmin`,
 * the same notion the clear uses). Through the real analyze route:
 *
 *   (a) a player tags MatchTime to make the teams: one line, nothing
 *       written, the match stays UPCOMING;
 *   (b) a player asks to SEE teams that are not made yet: told the
 *       organiser will share them;
 *   (c) an organiser asks the same: told how to make them (unchanged);
 *   (d) an organiser (an ADMIN, not the owner) makes them: built as before;
 *   (e) a player's message that is IN and "make the teams": the IN is
 *       applied, the teams half refused in the same one reply.
 *
 * The admin group (HQ) already took team builds from organisers only
 * (`admin-group-understand.ts`, `onlyOrganisers("teams")`); its tests are
 * `admin-group-understand.test.ts`.
 */
import { test, expect, resetDb } from "../fixtures";
import { createGroup, SimGroup } from "./group";
import { clearExtractorStub, clearRouterStub, setExtractorStub, setRouterStub } from "../helpers/stub";

const teams = (action: "show" | "generate") => ({
  route: "balancer",
  facts: { action, includeRefs: [], teamNames: null, swaps: [], pairings: [] },
});

const PLAYER_GENERATE = "Only an organiser can make the teams; they'll share them before the game.";
const PLAYER_SHOW = "Teams aren't out yet; the organiser will share them before the game.";
const ADMIN_SHOW =
  "No teams generated yet. Tag me and ask for them in your own words (for example @Match Time generate the teams) and I'll sort them.";

const FULL_ATTENDANCE = ["owner", "alice", "pete", "dan", "felix", "greg", "henry", "ivan"].map((key) => ({
  key,
  status: "CONFIRMED" as const,
}));

async function teamRows(grp: SimGroup): Promise<number> {
  const rows = await grp.db.all<{ id: string }>(`SELECT id FROM "TeamAssignment" WHERE "matchId" = $1`, [grp.matchId!]);
  return rows.length;
}

async function matchStatus(grp: SimGroup): Promise<string> {
  const row = await grp.db.one<{ status: string }>(`SELECT status FROM "Match" WHERE id = $1`, [grp.matchId!]);
  return row!.status;
}

/** Match day (teams are built only on the day), eight in: two full sides. */
async function club(request: Parameters<typeof createGroup>[0], db: Parameters<typeof createGroup>[1], attendance = FULL_ATTENDANCE) {
  return (await createGroup(request, db, { maxPlayers: 8, attendance, upcomingMatch: { daysFromNow: 0 } })).attach(request);
}

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  resetDb();
});

test("(a) a player asks to make the teams: one line, nothing written", async ({ request, db }) => {
  const grp = await club(request, db);
  const r = await grp.post("pete", "@Match Time generate the teams", { tag: true, ...teams("generate") });
  expect(r.reply).toBe(PLAYER_GENERATE);
  expect(await teamRows(grp)).toBe(0);
  expect(await matchStatus(grp)).toBe("UPCOMING");
});

test("(b) a player asks to see teams not made yet: the organiser will share them", async ({ request, db }) => {
  const grp = await club(request, db);
  const r = await grp.post("pete", "@Match Time show me the teams", { tag: true, ...teams("show") });
  expect(r.reply).toBe(PLAYER_SHOW);
  expect(await teamRows(grp)).toBe(0);
});

test("(c) an organiser asks to see teams not made yet: told how to make them", async ({ request, db }) => {
  const grp = await club(request, db);
  const r = await grp.post("alice", "@Match Time show me the teams", { tag: true, ...teams("show") });
  expect(r.reply).toBe(ADMIN_SHOW);
});

test("(d) an organiser (an ADMIN) makes the teams, and a player can then see them", async ({ request, db }) => {
  const grp = await club(request, db);
  const r = await grp.post("alice", "@Match Time generate the teams", { tag: true, ...teams("generate") });
  expect(r.reply ?? "").toContain("Red");
  expect(await teamRows(grp)).toBe(8);
  expect(await matchStatus(grp)).toBe("TEAMS_GENERATED");

  const shown = await grp.post("pete", "@Match Time show me the teams", { tag: true, ...teams("show") });
  expect(shown.reply ?? "").toContain("Red");
  expect(shown.reply).not.toBe(PLAYER_SHOW);
});

test.describe("(e) a player's IN with 'make the teams'", () => {
  test.afterEach(() => {
    clearRouterStub();
    clearExtractorStub();
  });

  test("the IN is applied, the teams half refused in the one reply, nothing built", async ({ request, db }) => {
    // Seven in; Ivan's message brings the eighth and asks for the teams.
    const grp = await club(request, db, FULL_ATTENDANCE.filter((a) => a.key !== "ivan"));
    const body = "@Match Time I'm in, make the teams";
    setRouterStub({ floor: false, bodies: { [body]: ["self_att", "balancer"] } });
    setExtractorStub({
      byExtractor: {
        attendance: {
          [body]: {
            claims: [
              {
                subject: "self", personRef: "", personNamed: false, polarity: "in", tense: "present",
                contingent: false, conditionOn: "none", confidence: 0.95, replaces: "",
              },
            ],
            affirmation: "none",
            sideRequests: [],
          },
        },
        teams: { [body]: teams("generate").facts },
      },
    });
    const res = await grp.postBatch([{ player: "ivan", body, tag: true }]);
    expect(await grp.attendanceOf("ivan")).toMatchObject({ status: "CONFIRMED" });
    expect(await teamRows(grp)).toBe(0);
    expect(await matchStatus(grp)).toBe("UPCOMING");
    // Exactly ONE reply for the message, carrying the refusal once; no
    // separate group post beside it (review of 7b13f781).
    expect(res.results).toHaveLength(1);
    const said = [res.results[0]?.reply ?? "", ...res.groupPosts].join("\n");
    expect(said.split(PLAYER_GENERATE)).toHaveLength(2);
    expect(res.groupPosts.filter((p) => p.includes(PLAYER_GENERATE))).toEqual([]);
    expect(res.results[0].reply ?? "").toContain(PLAYER_GENERATE);
  });
});
