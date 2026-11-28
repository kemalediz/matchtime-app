/**
 * Group-simulator scenario: an OPEN SQUAD (no squad limit, open-squad.ts)
 * already at its minimum asks its partner clubs for more players
 * (Monday night vets, 28 Nov 2026).
 *
 * The Vets' game: minimum 12, the activity's places 16, the match's 14,
 * and 13 in. The organiser asked MatchTime to find more players and every
 * partner was "not asked, you already have enough players for this
 * game". Kemal: "Vets group can scale up as the pitch is quite big". An
 * open squad has no squad limit, so an organiser's own request is always
 * asked (`requestedAskPlaces`), for a couple more when none is named
 * (`OPEN_SQUAD_EXTRA_ASK`). The automatic asks keep the minimum.
 *
 * Stubbed: the router says admin_ops and the admin extractor says
 * `recruit` from `playersFrom: "partners"`, which IS the classification
 * (as `partner-ask-words.spec.ts`). Everything after is the shipped code.
 * Makes no model calls.
 */
import type { APIRequestContext } from "@playwright/test";
import { test, expect, resetDb } from "../fixtures";
import type { TestDb } from "../helpers/test-db";
import { createGroup, SimGroup } from "./group";

const ASK_ALL = "@Match Time find us more players from our partner clubs";

const recruitFromPartners = {
  route: "admin_ops",
  facts: {
    action: "recruit",
    payerRef: "",
    count: 0,
    coveredRefs: [],
    undo: false,
    matchDay: "",
    phrase: "",
    note: "",
    lookbackMatches: 0,
    playersFrom: "partners",
    clubRef: "",
  },
};

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  resetDb();
});
test.afterAll(() => {
  resetDb();
});

const IN13 = ["owner", "alice", "brian", "pete", "dan", "felix", "greg", "henry", "ivan", "jake", "kyle", "liam", "mike"];

let vets: SimGroup;
let sutton: SimGroup;
let fnf: SimGroup;

async function world(request: APIRequestContext, db: TestDb) {
  if (!vets) {
    vets = await createGroup(request, db, {
      name: "Monday night vets",
      maxPlayers: 14,
      attendance: IN13.map((key) => ({ key, status: "CONFIRMED" as const })),
    });
    sutton = await createGroup(request, db, { name: "Sutton Football Club", upcomingMatch: false });
    fnf = await createGroup(request, db, { name: "FNF", upcomingMatch: false });
    await db.run(`UPDATE "Organisation" SET "openSquad" = true WHERE id = $1`, [vets.orgId]);
    // The Vets' activity: minimum 12, 16 places; the match row keeps its 14.
    await db.run(`UPDATE "Activity" SET "minPlayers" = 12, "maxPlayers" = 16 WHERE "orgId" = $1`, [vets.orgId]);
    for (const [partner, id] of [
      [sutton, "sim-os-sutton"],
      [fnf, "sim-os-fnf"],
    ] as const) {
      await db.run(
        `INSERT INTO "ClubPartnership" (id,"askerOrgId","partnerOrgId",status,"partnerApproval","askerAcceptedAt","partnerAcceptedAt","createdByUserId","createdAt","updatedAt")
         VALUES ($1,$2,$3,'active','each-ask',now(),now(),$4,now(),now())`,
        [id, vets.orgId, partner.orgId, vets.player("owner").userId],
      );
    }
  }
  return vets.attach(request);
}

const asks = (db: TestDb) =>
  db.all<{ partnerOrgId: string; status: string; places: number }>(
    `SELECT "partnerOrgId", status, places FROM "PartnerAsk" WHERE "askerOrgId" = $1 ORDER BY "createdAt"`,
    [vets.orgId],
  );

test("an open squad above its minimum: every partner is asked, never 'enough players'", async ({ request, db }) => {
  const g = await world(request, db);
  const r = await g.post("owner", ASK_ALL, { ...recruitFromPartners, tag: true });
  const reply = r.reply ?? "";
  expect(reply).not.toMatch(/enough players/);
  expect(reply).not.toMatch(/every place in this game is taken/);
  expect(reply.split("\n")[0]).toBe("I've asked your partner clubs:");
  expect(reply).toContain("• *Sutton Football Club*: waiting for their organisers to say yes.");
  expect(reply).toContain("• *FNF*: waiting for their organisers to say yes.");
  expect(reply).toContain("I asked for 2 players.");
  const rows = await asks(db);
  expect(rows.map((x) => [x.partnerOrgId, x.status, x.places])).toEqual([
    [sutton.orgId, "awaiting-approval", 2],
    [fnf.orgId, "awaiting-approval", 2],
  ]);
});

test("past the match's own 14: still asked (no squad limit)", async ({ request, db }) => {
  const g = await world(request, db);
  // Close the first round so the pair can be asked again.
  await db.run(`UPDATE "PartnerAsk" SET status = 'cancelled', "closedAt" = now() WHERE "askerOrgId" = $1`, [vets.orgId]);
  // 15 in: past the match's 14 (and the activity's 16 is no cap either).
  let pos = IN13.length;
  for (const key of ["noah", "quinn"]) {
    await db.run(
      `INSERT INTO "Attendance" (id, "matchId", "userId", status, position, "updatedAt") VALUES ($1, $2, $3, 'CONFIRMED', $4, now())`,
      [`sim-os-att-${key}`, g.matchId, g.player(key).userId, ++pos],
    );
  }
  const r = await g.post("owner", ASK_ALL, { ...recruitFromPartners, tag: true });
  expect(r.reply ?? "").not.toMatch(/enough players/);
  expect((await asks(db)).filter((x) => x.status === "awaiting-approval")).toHaveLength(2);
});
