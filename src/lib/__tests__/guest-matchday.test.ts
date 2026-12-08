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
  sentNotification: { findMany: vi.fn() },
  adminTeamProposal: { findUnique: vi.fn() },
}));
vi.mock("../db", () => ({ db: dbMock }));
const outRoute = vi.hoisted(() => ({ dmOutReachesGuestMatch: vi.fn() }));
vi.mock("../guest-dm-out-route", () => outRoute);

import { guestGearReminderDms, guestMatchdayDms, guestRatingContext } from "../guest-matchday";
import { guestTeamsFingerprint } from "../guest-matchday-rules";

const KICKOFF = new Date("2026-12-08T21:30:00Z");
const AT_17 = new Date("2026-12-08T17:05:00Z");

type Row = { userId: string; status: string; phone?: string | null };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const att = (r: Row) => ({
  userId: r.userId,
  status: r.status,
  user: { name: cap(r.userId), phoneNumber: r.phone === undefined ? `+4477009${r.userId.padEnd(5, "0").slice(0, 5)}` : r.phone },
});

function game(over: { status?: string; venue?: string; fee?: number | null; collects?: boolean; rows?: Row[]; teams?: Array<{ userId: string; team: string }>; changedAt?: Date | null } = {}) {
  return {
    id: "m1",
    teamsChangedAt: over.changedAt === undefined ? new Date("2026-12-08T12:00:00Z") : over.changedAt,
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
    teamAssignments: (over.teams ?? []).map((x) => ({ ...x, user: { name: cap(x.userId) } })),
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
  dbMock.sentNotification.findMany.mockResolvedValue([]);
  dbMock.adminTeamProposal.findUnique.mockResolvedValue(null);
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

  it("teams made (generated or published): his side's name, in his language, the same rule as the group", async () => {
    const teams = [
      { userId: "cem", team: "RED" },
      { userId: "sidney", team: "YELLOW" },
    ];
    for (const status of ["TEAMS_GENERATED", "TEAMS_PUBLISHED", "UPCOMING"]) {
      const by = Object.fromEntries((await run(game({ status, teams }))).map((d) => [d.targetUser, d.text]));
      expect(by.cem).toContain("You're on *Red*.");
      expect(by.sidney).toContain("Takımın: *Sarı*.");
    }
  });
});

const TEAMS = [
  { userId: "cem", team: "RED" },
  { userId: "bob", team: "RED" },
  { userId: "sidney", team: "YELLOW" },
];
const LABELS = { cem: ["Red", "Yellow"], sidney: ["Kırmızı", "Sarı"] } as Record<string, [string, string]>;
const fp = (u: string, sheet = TEAMS) => guestTeamsFingerprint(u, sheet, LABELS[u]);
const MATCHDAY_SENT = ["m1:guest-matchday:cem", "m1:guest-matchday:sidney"];

describe("the team sheet folded into the match-day DM", () => {
  it("teams exist before his match-day DM: it carries the sheet, and records the sheet as his", async () => {
    const dms = await run(game({ teams: TEAMS }));
    const cem = dms.find((d) => d.targetUser === "cem")!;
    expect(cem.key).toBe("m1:guest-matchday:cem");
    expect(cem.text).toBe(
      "⚽ Reminder: you're playing for *Sutton FC*: Tue 8 Dec, 21:30 at Goals Sutton. You're on *Red*. £8 a game, pay link after the game. Can't make it after all? Reply *OUT* here.\n\n" +
        "⚽ *Teams for tonight*: 21:30 at Goals Sutton\n\n*Red*:\n1. Cem\n2. Bob\n\n*Yellow*:\n1. Sidney",
    );
    expect(cem.teamsShown).toEqual({ key: `m1:guest-teams:cem:${fp("cem")}:1` });
    // No separate follow-up in the same poll.
    expect(dms.filter((d) => d.key.includes(":guest-teams:"))).toEqual([]);
    const sidney = dms.find((d) => d.targetUser === "sidney")!;
    expect(sidney.text).toContain("⚽ *Bu akşamın takımları*, 21:30, Goals Sutton");
  });

  it("no teams: the plain DM, nothing recorded", async () => {
    const dms = await run();
    for (const d of dms) expect(d.teamsShown).toBeUndefined();
  });
});

describe("the teams follow-up DM", () => {
  it("after the match-day DM went: the group's sheet plus a line naming his team, in his language", async () => {
    const dms = await run(game({ teams: TEAMS }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT);
    const by = Object.fromEntries(dms.map((d) => [d.targetUser, d]));
    expect(by.cem).toMatchObject({ kind: "dm", matchId: "m1", key: `m1:guest-teams:cem:${fp("cem")}:1` });
    expect(by.cem.text).toBe(
      "⚽ *Teams for tonight*: 21:30 at Goals Sutton\n\n*Red*:\n1. Cem\n2. Bob\n\n*Yellow*:\n1. Sidney\n\nYou're playing for *Sutton FC* on *Red*.",
    );
    expect(by.sidney.text).toContain("*Sutton FC* için oynuyorsun, takımın: *Sarı*.");
    expect(by.cem.teamsShown).toBeUndefined();
  });

  it("a confirmed guest the sheet left out is told he is not on a team yet, and named under the sheet", async () => {
    const teams = TEAMS.filter((x) => x.userId !== "cem");
    const dms = await run(game({ teams }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT);
    const cem = dms.find((d) => d.targetUser === "cem")!;
    expect(cem.text).toContain("Not on a team yet: Cem");
    expect(cem.text.endsWith("You're in for *Sutton FC* but not on a team yet.")).toBe(true);
  });

  it("his newest sheet is this one: nothing", async () => {
    const mine = [`m1:guest-teams:cem:${fp("cem")}:1`, `m1:guest-teams:sidney:${fp("sidney")}:1`];
    dbMock.sentNotification.findMany.mockResolvedValue(mine.map((key) => ({ key, createdAt: new Date("2026-12-08T18:00:00Z") })));
    expect(await run(game({ teams: TEAMS }), new Date("2026-12-08T19:30:00Z"), [...MATCHDAY_SENT, ...mine])).toEqual([]);
  });

  const REMADE = [
    { userId: "cem", team: "YELLOW" },
    { userId: "bob", team: "RED" },
    { userId: "sidney", team: "RED" },
  ];

  it("remade: a new sheet goes again, but not within 15 minutes of his last one", async () => {
    const now = new Date("2026-12-08T19:00:00Z");
    dbMock.sentNotification.findMany.mockResolvedValue([
      { key: `m1:guest-teams:cem:${fp("cem")}:1`, createdAt: new Date("2026-12-08T18:50:00Z") },
      { key: `m1:guest-teams:sidney:${fp("sidney")}:1`, createdAt: new Date("2026-12-08T18:40:00Z") },
    ]);
    const dms = await run(game({ teams: REMADE }), now, MATCHDAY_SENT);
    // Cem had his 10 minutes ago: waits. Sidney's was 20 minutes ago: goes, as his 2nd.
    expect(dms.map((d) => d.targetUser)).toEqual(["sidney"]);
    expect(dms[0].key).toBe(`m1:guest-teams:sidney:${fp("sidney", REMADE)}:2`);
    expect(dbMock.sentNotification.findMany.mock.calls[0][0].where).toEqual({ matchId: "m1", key: { startsWith: "m1:guest-teams:" } });
  });

  it("A, then B, then A: A goes again, under a fresh key", async () => {
    dbMock.sentNotification.findMany.mockResolvedValue([
      { key: `m1:guest-teams:cem:${fp("cem")}:1`, createdAt: new Date("2026-12-08T18:00:00Z") },
      { key: `m1:guest-teams:cem:${fp("cem", REMADE)}:2`, createdAt: new Date("2026-12-08T18:30:00Z") },
    ]);
    const dms = await run(game({ teams: TEAMS, rows: [{ userId: "cem", status: "CONFIRMED" }, { userId: "bob", status: "CONFIRMED" }, { userId: "sidney", status: "CONFIRMED" }] }), new Date("2026-12-08T19:00:00Z"), MATCHDAY_SENT);
    const cem = dms.find((d) => d.targetUser === "cem")!;
    expect(cem.key).toBe(`m1:guest-teams:cem:${fp("cem")}:3`);
  });

  it("settle: a sheet changed less than 3 minutes ago waits; a burst of edits gives one DM with the final sheet", async () => {
    const now = new Date("2026-12-08T18:50:00Z");
    expect(await run(game({ teams: TEAMS, changedAt: new Date("2026-12-08T18:48:30Z") }), now, MATCHDAY_SENT)).toEqual([]);
    const settled = await run(game({ teams: REMADE, changedAt: new Date("2026-12-08T18:47:00Z") }), now, MATCHDAY_SENT);
    expect(settled.map((d) => d.key).sort()).toEqual([`m1:guest-teams:cem:${fp("cem", REMADE)}:1`, `m1:guest-teams:sidney:${fp("sidney", REMADE)}:1`]);
  });

  it("teams proposed in the admin group and still waiting for YES: no team, no sheet, no follow-up", async () => {
    for (const state of ["proposed", "uneven-asked", "set-aside"]) {
      dbMock.adminTeamProposal.findUnique.mockResolvedValue({ state });
      expect(await run(game({ teams: TEAMS }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT)).toEqual([]);
      const first = await run(game({ teams: TEAMS }));
      for (const d of first) {
        expect(d.key).toMatch(/:guest-matchday:/);
        expect(d.text).not.toMatch(/You're on|Takımın|Teams for tonight|takımları/);
        expect(d.teamsShown).toBeUndefined();
      }
    }
    expect(dbMock.adminTeamProposal.findUnique).toHaveBeenCalledWith({ where: { matchId: "m1" }, select: { state: true } });
  });

  it("approved with YES: the sheet goes", async () => {
    dbMock.adminTeamProposal.findUnique.mockResolvedValue({ state: "approved" });
    expect((await run(game({ teams: TEAMS }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT)).length).toBe(2);
  });

  it("a club whose organisers announce the teams: the group never gets a sheet from MatchTime, so neither does he", async () => {
    const dms = await guestMatchdayDms(game({ teams: TEAMS }), { now: new Date("2026-12-08T18:50:00Z"), sentKeys: new Set(MATCHDAY_SENT), organisersAnnounce: true });
    expect(dms).toEqual([]);
    const first = await guestMatchdayDms(game({ teams: TEAMS }), { now: AT_17, sentKeys: new Set(), organisersAnnounce: true });
    for (const d of first) expect(d.text).not.toMatch(/You're on|Takımın|Teams for tonight/);
    expect(dbMock.adminTeamProposal.findUnique).not.toHaveBeenCalled();
  });

  it("a cancelled or completed match: no follow-up", async () => {
    for (const status of ["CANCELLED", "COMPLETED"]) {
      expect(await run(game({ status, teams: TEAMS }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT)).toEqual([]);
    }
  });

  it("no phone: no follow-up", async () => {
    const dms = await run(game({ teams: TEAMS, rows: [{ userId: "cem", status: "CONFIRMED", phone: null }, { userId: "sidney", status: "CONFIRMED" }] }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT);
    expect(dms.map((d) => d.targetUser)).toEqual(["sidney"]);
  });

  it("an ordinary member, or a guest the club adopted as a member (no live guest row for this match): no follow-up", async () => {
    // bob is a member: the guest-row read never returns him, so he gets nothing.
    const dms = await run(game({ teams: TEAMS }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT);
    expect(dms.map((d) => d.targetUser).sort()).toEqual(["cem", "sidney"]);
    // cem adopted: his guest marks cleared, so no guest row.
    dbMock.membership.findMany.mockImplementation(({ where }: { where: { guestMatchId?: string; userId: { in: string[] } } }) => {
      if (where.guestMatchId) return Promise.resolve(GUEST_ROWS.filter((g) => g.userId !== "cem" && where.userId.in.includes(g.userId)));
      return Promise.resolve([{ userId: "sidney", orgId: "fnf", subMatchInviteDm: true }]);
    });
    expect((await run(game({ teams: TEAMS }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT)).map((d) => d.targetUser)).toEqual(["sidney"]);
  });

  it("at or after kickoff: nothing", async () => {
    expect(await run(game({ teams: TEAMS }), KICKOFF, MATCHDAY_SENT)).toEqual([]);
  });

  it("in the club's quiet hours: nothing", async () => {
    const dms = await guestMatchdayDms(game({ teams: TEAMS }), {
      now: new Date("2026-12-08T18:50:00Z"),
      sentKeys: new Set(MATCHDAY_SENT),
      quiet: { enabled: true, from: "18:00", to: "23:00" } as never,
    });
    expect(dms).toEqual([]);
  });

  it("a bench or dropped guest gets no sheet; an opted-out guest neither", async () => {
    dbMock.membership.findMany.mockImplementation(({ where }: { where: { guestMatchId?: string; userId: { in: string[] } } }) => {
      if (where.guestMatchId) return Promise.resolve(GUEST_ROWS.map((g) => (g.userId === "cem" ? { ...g, subMatchInviteDm: false } : g)).filter((g) => where.userId.in.includes(g.userId)));
      return Promise.resolve([{ userId: "sidney", orgId: "fnf", subMatchInviteDm: true }]);
    });
    const teams = [...TEAMS, { userId: "deniz", team: "YELLOW" }, { userId: "emre", team: "RED" }];
    const dms = await run(game({ teams }), new Date("2026-12-08T18:50:00Z"), MATCHDAY_SENT);
    expect(dms.map((d) => d.targetUser)).toEqual(["sidney"]);
  });
});

describe("the gear reminder for guests", () => {
  const text = (lang: string) => `gear:${lang}`;
  it("one DM per live confirmed opted-in guest, in his language, keyed per guest", async () => {
    const dms = await guestGearReminderDms(game(), { now: new Date("2026-12-08T19:40:00Z"), sentKeys: new Set(), text });
    expect(dms.map((d) => [d.targetUser, d.key, d.text]).sort()).toEqual([
      ["cem", "m1:football-gear-reminder:cem", "gear:en"],
      ["sidney", "m1:football-gear-reminder:sidney", "gear:tr"],
    ]);
  });

  it("an ordinary member or an adopted guest (no live guest row): no gear DM", async () => {
    dbMock.membership.findMany.mockImplementation(({ where }: { where: { guestMatchId?: string; userId: { in: string[] } } }) => {
      if (where.guestMatchId) return Promise.resolve(GUEST_ROWS.filter((g) => g.userId !== "cem" && where.userId.in.includes(g.userId)));
      return Promise.resolve([{ userId: "sidney", orgId: "fnf", subMatchInviteDm: true }]);
    });
    const dms = await guestGearReminderDms(game(), { now: new Date("2026-12-08T19:40:00Z"), sentKeys: new Set(), text });
    expect(dms.map((d) => d.targetUser)).toEqual(["sidney"]);
  });

  it("claimed already, opted out, or in quiet hours: not sent", async () => {
    const sent = new Set(["m1:football-gear-reminder:cem"]);
    expect((await guestGearReminderDms(game(), { now: new Date("2026-12-08T19:40:00Z"), sentKeys: sent, text })).map((d) => d.targetUser)).toEqual(["sidney"]);
    dbMock.membership.findMany.mockImplementation(({ where }: { where: { guestMatchId?: string; userId: { in: string[] } } }) => {
      if (where.guestMatchId) return Promise.resolve(GUEST_ROWS.filter((g) => where.userId.in.includes(g.userId)));
      return Promise.resolve([{ userId: "sidney", orgId: "fnf", subMatchInviteDm: false }]);
    });
    expect((await guestGearReminderDms(game(), { now: new Date("2026-12-08T19:40:00Z"), sentKeys: sent, text }))).toEqual([]);
    const quiet = { enabled: true, from: "19:00", to: "23:00" } as never;
    expect(await guestGearReminderDms(game(), { now: new Date("2026-12-08T19:40:00Z"), sentKeys: new Set(), quiet, text })).toEqual([]);
  });
});

describe("the rating DM for guests: his language and his home club's opt-out", () => {
  it("a partner guest: his home club's language; opted out of ratings at home: marked", async () => {
    dbMock.membership.findMany.mockImplementation(({ where }: { where: { guestMatchId?: string; userId: { in: string[] } } }) => {
      if (where.guestMatchId) return Promise.resolve([{ userId: "sidney", guestFromOrgId: "fnf" }, { userId: "cem", guestFromOrgId: null }].filter((g) => where.userId.in.includes(g.userId)));
      return Promise.resolve([{ userId: "sidney", orgId: "fnf", subRatingDm: false }]);
    });
    const ctx = await guestRatingContext("sutton", "m1", ["sidney", "cem", "bob"]);
    expect(ctx.get("sidney")).toEqual({ lang: "tr", optedOut: true });
    // A pool guest has no home club: the match club's rules (not in the map).
    expect(ctx.has("cem")).toBe(false);
    // Read without `leftAt`: by the morning after he is a past guest.
    const where = dbMock.membership.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ orgId: "sutton", guestMatchId: "m1" });
    expect(where.leftAt).toBeUndefined();
  });

  it("a failed read: an empty map (the club's rules, as before)", async () => {
    dbMock.membership.findMany.mockRejectedValue(new Error("down"));
    expect((await guestRatingContext("sutton", "m1", ["sidney"])).size).toBe(0);
  });
});
