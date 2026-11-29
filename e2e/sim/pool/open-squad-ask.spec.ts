/**
 * POOL SCENARIOS: an OPEN SQUAD at its minimum asks the MatchTime player
 * pool in words (Monday night vets, 28 Nov 2026; review of #639).
 *
 * The Vets' game: no squad limit, minimum 12, 13 in. Before #639 the pool
 * said "every place in this game is taken". #639 made an organiser's own
 * request always asked, for max(shortfall, 2) when no number is named
 * (`requestedAskPlaces`). The review of #639 then bounded that ask by its
 * own number, as a fixed squad's: the round closes once 2 have a place,
 * and a third yes hears the place has gone (item 1); and the second wave
 * goes while the round is short, though the automatic count is 0 (item 2).
 *
 * Stubbed ($0): the router and the admin extractor say "recruit, from the
 * pool", which IS the classification (as `hq-ask.spec.ts`). Everything
 * after is the shipped code.
 */
import { scenario, scenarios, stubbedOnly, expect } from "./fixtures";
import { askOf, at, near, offersOf, openClub, pollPlatform, poolPlayer, proveOffer, tapLinkIn, tapOffer } from "./offers-world";
import type { PoolWorld } from "./world";
import { clearPipelineStubs, engineOn } from "../../helpers/stub";

const ADMIN_FACTS = { payerRef: "", count: 0, coveredRefs: [], undo: false, matchDay: "", phrase: "", note: "", lookbackMatches: 0, clubRef: "" };
const fromPool = { action: "recruit", ...ADMIN_FACTS, playersFrom: "pool", toMatchTime: true };
const ASK = "@Match Time can you find us a couple more players from the pool";
const IN13 = ["owner", "alice", "brian", "pete", "dan", "felix", "greg", "henry", "ivan", "jake", "kyle", "liam", "mike"];

/** The Vets: open squad, minimum 12, 13 in, HQ, the pool on. */
async function vets(pool: PoolWorld, key: string) {
  const club = await openClub(pool, key, {
    name: "Monday night vets",
    hq: true,
    maxPlayers: 14,
    attendance: IN13.map((k) => ({ key: k, status: "CONFIRMED" as const })),
  });
  await pool.db.run(`UPDATE "Organisation" SET "openSquad" = true WHERE id = $1`, [club.group.orgId]);
  await pool.db.run(`UPDATE "Activity" SET "minPlayers" = 12, "maxPlayers" = 16 WHERE id = $1`, [club.group.activityId]);
  return club;
}

const poolAsks = (pool: PoolWorld, orgId: string) =>
  pool.db.all<{ via: string; places: number; status: string }>(`SELECT via, places, status FROM "PoolAsk" WHERE "orgId" = $1 ORDER BY "createdAt"`, [orgId]);
const guestsIn = (pool: PoolWorld, matchId: string) =>
  pool.db.count(`SELECT count(*) FROM "GuestPlace" g JOIN "Attendance" a ON a."matchId" = g."matchId" AND a."userId" = g."userId" WHERE g."matchId" = $1 AND a.status = 'CONFIRMED'`, [matchId]);

scenarios("an open squad at its minimum asks the pool (Vets, review of #639)", () => {
  scenario.afterEach(() => clearPipelineStubs());

  scenario("asked in words: a round for 2, offers sent, never 'every place is taken'; it closes once 2 have a place, a third yes has gone", async ({ pool, page, browser }) => {
    stubbedOnly();
    const club = await vets(pool, "vets");
    const players = [];
    for (const k of ["p1", "p2", "p3", "p4"]) players.push(await poolPlayer(pool, k, { at: near(club) }));
    pool.arm(() => engineOn({ [ASK]: { route: "ask_group", facts: fromPool } }));
    const t0 = at(club.kickoff, -8);

    const ex = await club.hq.say("owner", ASK, { now: t0, poolOpen: true });

    const hq = ex.sent.find((m) => m.to === "vets.hq");
    expect(hq?.text).toMatch(/^🔎 Asking nearby players from the MatchTime player pool for 2 places on /);
    expect(ex.sent.map((m) => m.text).join("\n")).not.toMatch(/every place in this game is taken|enough players/);
    expect(await poolAsks(pool, club.group.orgId)).toEqual([{ via: "words", places: 2, status: "open" }]);
    const offers = ex.sent.filter((m) => m.purpose === "pool-offer");
    expect(offers).toHaveLength(4);
    await pollPlatform(pool, { now: t0 });

    pool.note("the third player has his offer open before the round fills");
    const ctx3 = await browser.newContext();
    const p3 = await ctx3.newPage();
    const link3 = tapLinkIn(offers.find((m) => m.to === "p3")!);
    expect(await proveOffer(pool, p3, link3)).toBe("open");

    expect(await tapOffer(pool, page, tapLinkIn(offers.find((m) => m.to === "p1")!), "yes")).toBe("in");
    expect(await askOf(pool, club)).toMatchObject({ status: "open" });
    const ctx2 = await browser.newContext();
    expect(await tapOffer(pool, await ctx2.newPage(), tapLinkIn(offers.find((m) => m.to === "p2")!), "yes")).toBe("in");
    await ctx2.close();
    expect(await askOf(pool, club)).toMatchObject({ status: "filled", closeReason: "filled" });

    await p3.getByTestId("pool-offer-yes").click();
    const root = p3.getByTestId("pool-offer-page");
    await expect(root).not.toHaveAttribute("data-state", "open", { timeout: 20_000 });
    expect(await root.getAttribute("data-state")).toBe("gone");
    await ctx3.close();

    expect(await guestsIn(pool, club.group.matchId!)).toBe(2);
    expect((await offersOf(pool, players[2]))[0].outcome).toBe("expired");
  });

  scenario("the second wave goes 30 minutes later while the round is short, though the automatic count is 0", async ({ pool }) => {
    stubbedOnly();
    const club = await vets(pool, "vw2");
    for (const k of ["q1", "q2", "q3", "q4", "q5", "q6"]) await poolPlayer(pool, k, { at: near(club) });
    pool.arm(() => engineOn({ [ASK]: { route: "ask_group", facts: fromPool } }));
    const t0 = at(club.kickoff, -8);

    const ex = await club.hq.say("owner", ASK, { now: t0, poolOpen: true });
    expect(ex.sent.filter((m) => m.purpose === "pool-offer")).toHaveLength(4);
    await pollPlatform(pool, { now: t0 });

    const later = await pollPlatform(pool, { now: new Date(t0.getTime() + 31 * 60_000) });
    expect(later.queued.filter((m) => m.purpose === "pool-offer")).toHaveLength(2);
    expect(await pool.db.count(`SELECT count(*) FROM "PoolOffer" WHERE wave = 2 AND "orgId" = $1`, [club.group.orgId])).toBe(2);
    expect(await askOf(pool, club)).toMatchObject({ status: "open" });
  });
});
