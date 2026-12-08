/**
 * THE GUEST'S MATCH-DAY DM (Kemal, 8 Dec 2026): who gets it and what it
 * says. A guest is not in the club's group, so he never sees the match-day
 * posts or the team sheet; on 8 Dec a guest had to be sent the venue by
 * hand. Each CONFIRMED guest of a live match gets ONE DM: the club, the day
 * and time, the venue (left out when blank), his team once the teams are
 * published, the fee when known (the pay link only when the club collects
 * through MatchTime), and the OUT line only where his DM OUT reaches this
 * match. A partner guest reads it in his own club's language (plan D9), a
 * pool guest in the match club's. Never to a member, the bench, a dropped
 * guest, or an opted-out guest.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  membership: { findMany: vi.fn() },
  organisation: { findMany: vi.fn() },
  match: { findUnique: vi.fn() },
}));
vi.mock("../db", () => ({ db: dbMock }));
const outRoute = vi.hoisted(() => ({ dmOutReachesGuestMatch: vi.fn() }));
vi.mock("../guest-dm-out-route", () => outRoute);

import { guestMatchdayDms } from "../guest-matchday";

const KICKOFF = new Date("2026-12-08T21:30:00Z");
const AT_17 = new Date("2026-12-08T17:05:00Z");

type Row = { userId: string; status: string; phone?: string | null };
const att = (r: Row) => ({ userId: r.userId, status: r.status, user: { phoneNumber: r.phone === undefined ? `+4477009${r.userId.padEnd(5, "0").slice(0, 5)}` : r.phone } });

function game(over: { status?: string; venue?: string; fee?: number | null; collects?: boolean; rows?: Row[]; teams?: Array<{ userId: string; team: string }> } = {}) {
  return {
    id: "m1",
    date: KICKOFF,
    status: over.status ?? "UPCOMING",
    feePerPlayer: over.fee === undefined ? 8 : over.fee,
    teamLabels: [] as string[],
    attendances: (over.rows ?? [
      { userId: "sidney", status: "CONFIRMED" },
      { userId: "cem", status: "CONFIRMED" },
      { userId: "bob", status: "CONFIRMED" },
      { userId: "deniz", status: "BENCH" },
      { userId: "emre", status: "DROPPED" },
    ]).map(att),
    teamAssignments: over.teams ?? [],
    activity: {
      orgId: "sutton",
      venue: over.venue ?? "Goals Sutton",
      feePerPlayer: null,
      feeSplitTotal: false,
      sport: { teamLabels: [] as string[] },
      org: {
        name: "Sutton FC",
        language: "en",
        teamLabels: [] as string[],
        paymentCollectionEnabled: over.collects ?? true,
        paymentHolderId: (over.collects ?? true) ? "kemal" : null,
      },
    },
  };
}

/** Live guest rows of match m1 at Sutton: sidney from FNF (Turkish), cem from the pool, deniz and emre guests too. */
const GUEST_ROWS = [
  { userId: "sidney", guestFromOrgId: "fnf", subMatchInviteDm: true },
  { userId: "cem", guestFromOrgId: null, subMatchInviteDm: true },
  { userId: "deniz", guestFromOrgId: null, subMatchInviteDm: true },
  { userId: "emre", guestFromOrgId: null, subMatchInviteDm: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.membership.findMany.mockImplementation(({ where }: { where: { orgId?: unknown; guestMatchId?: string; userId: { in: string[] } } }) => {
    if (where.guestMatchId) return Promise.resolve(GUEST_ROWS.filter((g) => where.userId.in.includes(g.userId)));
    // His home club rows (partner guests).
    return Promise.resolve([{ userId: "sidney", orgId: "fnf", subMatchInviteDm: true }]);
  });
  dbMock.organisation.findMany.mockResolvedValue([{ id: "fnf", language: "tr" }]);
  dbMock.match.findUnique.mockResolvedValue(null);
  outRoute.dmOutReachesGuestMatch.mockResolvedValue(true);
});

const run = (m = game(), now = AT_17, sent: string[] = []) => guestMatchdayDms(m, { now, sentKeys: new Set(sent) });

describe("who gets it", () => {
  it("each confirmed guest, once: never a member, the bench or a dropped guest", async () => {
    const dms = await run();
    expect(dms.map((d) => d.targetUser).sort()).toEqual(["cem", "sidney"]);
    for (const d of dms) {
      expect(d).toMatchObject({ kind: "dm", matchId: "m1", key: `m1:guest-matchday:${d.targetUser}` });
      expect(d.phone).not.toMatch(/^\+/);
    }
    // The guest rows are read for this match, live only, among the confirmed.
    const where = dbMock.membership.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ orgId: "sutton", leftAt: null, guestMatchId: "m1" });
    expect(where.userId.in.sort()).toEqual(["bob", "cem", "sidney"]);
  });

  it("before the send moment nothing is read or sent", async () => {
    expect(await run(game(), new Date("2026-12-08T16:30:00Z"))).toEqual([]);
    expect(dbMock.membership.findMany).not.toHaveBeenCalled();
  });

  it("a cancelled match: nothing", async () => {
    expect(await run(game({ status: "CANCELLED" }))).toEqual([]);
  });

  it("already sent (the key is claimed): not again", async () => {
    const dms = await run(game(), AT_17, ["m1:guest-matchday:sidney"]);
    expect(dms.map((d) => d.targetUser)).toEqual(["cem"]);
  });

  it("an opted-out guest (his guest row, or his home club's row) is skipped", async () => {
    dbMock.membership.findMany.mockImplementation(({ where }: { where: { guestMatchId?: string; userId: { in: string[] } } }) => {
      if (where.guestMatchId) return Promise.resolve(GUEST_ROWS.map((g) => (g.userId === "cem" ? { ...g, subMatchInviteDm: false } : g)).filter((g) => where.userId.in.includes(g.userId)));
      return Promise.resolve([{ userId: "sidney", orgId: "fnf", subMatchInviteDm: false }]);
    });
    expect(await run()).toEqual([]);
  });

  it("no phone: skipped", async () => {
    const dms = await run(game({ rows: [{ userId: "cem", status: "CONFIRMED", phone: null }, { userId: "sidney", status: "CONFIRMED" }] }));
    expect(dms.map((d) => d.targetUser)).toEqual(["sidney"]);
  });

  it("a read that fails sends nothing (fails closed)", async () => {
    dbMock.membership.findMany.mockRejectedValue(new Error("db down"));
    expect(await run()).toEqual([]);
  });
});

describe("what it says", () => {
  it("a partner guest in his own club's language; a pool guest in the match club's", async () => {
    const dms = await run();
    const by = Object.fromEntries(dms.map((d) => [d.targetUser, d.text]));
    expect(by.sidney).toBe(
      "⚽ Hatırlatma: *Sutton FC* için oynuyorsun: 8 Aralık Salı 21:30, Goals Sutton. Maç başı £8, ödeme bağlantısı maçtan sonra gelecek. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
    expect(by.cem).toBe(
      "⚽ Reminder: you're playing for *Sutton FC*: Tue 8 Dec, 21:30 at Goals Sutton. £8 a game, pay link after the game. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("the club does not collect through MatchTime: the fee, no pay link; no fee known: no price", async () => {
    const noCollect = await run(game({ collects: false, rows: [{ userId: "cem", status: "CONFIRMED" }] }));
    expect(noCollect[0].text).toBe("⚽ Reminder: you're playing for *Sutton FC*: Tue 8 Dec, 21:30 at Goals Sutton. £8 a game. Can't make it after all? Reply *OUT* here.");
    const noFee = await run(game({ fee: null, rows: [{ userId: "cem", status: "CONFIRMED" }] }));
    expect(noFee[0].text).not.toMatch(/£|pay link/);
  });

  it("the OUT line only where his DM OUT reaches this match", async () => {
    outRoute.dmOutReachesGuestMatch.mockImplementation(async (userId: string) => userId === "sidney");
    const by = Object.fromEntries((await run()).map((d) => [d.targetUser, d.text]));
    expect(by.sidney).toContain("YOKUM");
    expect(by.cem).not.toContain("OUT");
    expect(outRoute.dmOutReachesGuestMatch).toHaveBeenCalledWith("cem", "m1", AT_17);
  });

  it("no venue set: left out", async () => {
    const dms = await run(game({ venue: "  ", rows: [{ userId: "cem", status: "CONFIRMED" }] }));
    expect(dms[0].text).toMatch(/^⚽ Reminder: you're playing for \*Sutton FC\*: Tue 8 Dec, 21:30\. £8/);
  });

  it("teams published: his side's name, in his language; teams only generated: no team", async () => {
    const teams = [
      { userId: "cem", team: "RED" },
      { userId: "sidney", team: "YELLOW" },
    ];
    const pub = Object.fromEntries((await run(game({ status: "TEAMS_PUBLISHED", teams }))).map((d) => [d.targetUser, d.text]));
    expect(pub.cem).toContain("You're on *Red*.");
    expect(pub.sidney).toContain("Takımın: *Sarı*.");
    const gen = await run(game({ status: "TEAMS_GENERATED", teams }));
    for (const d of gen) expect(d.text).not.toMatch(/You're on|Takımın/);
  });
});
