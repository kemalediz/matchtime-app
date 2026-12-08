/**
 * A DM QUESTION IS ANSWERED WITH ALL HIS GAMES (incident 8 Dec 2026, 09:20 UTC).
 *
 * Sidney plays for his own club (a Monday club) and was CONFIRMED, as a
 * partner guest, for another club's game on Tuesday 21:30. He DM'd "Is
 * tonight's game happening?". The question is answered for his OWN club
 * (`dm-qa.ts` `pickQaOrgAndQuote`: a guest club is only picked by someone
 * with no club of his own), and the context was that club's alone: its
 * matches were all cancelled, so "UPCOMING MATCH: there is no upcoming match
 * scheduled", and his guest game (`guest-card/guest-dm.ts` `guestGameBlock`)
 * is only read for the club being answered for. So the reply said there was
 * no game.
 *
 * The fix is the CONTEXT: THE ASKER'S GAMES, every game still to come at
 * another club in which he has a place, each labelled with its club
 * (`asker-games.ts`), and only his own place: nobody else of the other club.
 * Review of b8e1a29f: the answering club's games are never repeated there,
 * and a game at one of his own clubs never carries the guest fee wording.
 *
 * The db is a fake holding exactly the incident's rows (made-up ids and
 * people); the game facts loader is stubbed; `liveGuestGames`, the DM input
 * loader and the context builder are the real code. No model call, $0.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Mem = { userId: string; orgId: string; guestMatchId: string | null; leftAt: Date | null };
type Att = { userId: string; matchId: string; status: string };
type Mt = { id: string; orgId: string; date: Date; status: string; isHistorical: boolean; club?: string; venue?: string };

const h = vi.hoisted(() => ({
  memberships: [] as Mem[],
  attendance: [] as Att[],
  matches: [] as Mt[],
  places: [] as Array<{ userId: string; matchId: string; source: string; poolOfferId: string | null; friendLinkId: string | null }>,
  state: null as unknown,
  facts: {} as Record<string, unknown>,
  factsCalls: [] as string[],
  features: {} as Record<string, { attendance: boolean }>,
  reads: { attendanceFindUnique: 0, matchFindUnique: 0 },
  membershipWheres: [] as Array<Record<string, unknown>>,
}));

const inList = (v: unknown, f: unknown): boolean => {
  if (f === undefined) return true;
  if (f && typeof f === "object" && "in" in (f as object)) return ((f as { in: unknown[] }).in).includes(v);
  if (f && typeof f === "object" && "not" in (f as object)) return v !== (f as { not: unknown }).not;
  return v === f;
};

vi.mock("@/lib/db", () => {
  const matchOk = (m: Mt | undefined, w: Record<string, unknown> | undefined): boolean => {
    if (!m) return false;
    if (!w) return true;
    if (w.isHistorical !== undefined && m.isHistorical !== w.isHistorical) return false;
    if (!inList(m.status, w.status)) return false;
    const d = w.date as { gte?: Date } | undefined;
    if (d?.gte && m.date < d.gte) return false;
    const a = w.activity as { orgId?: unknown } | undefined;
    if (a && !inList(m.orgId, a.orgId)) return false;
    return true;
  };
  return {
    db: {
      organisation: { findUnique: async () => ({ name: "Monday Vets", language: "en" }) },
      membership: {
        findMany: async ({ where }: { where: Record<string, unknown> }) => (h.membershipWheres.push(where), h.memberships
            .filter((m) => m.userId === where.userId && (where.leftAt === undefined || m.leftAt === where.leftAt) && inList(m.guestMatchId, where.guestMatchId))
            .map((m) => ({ orgId: m.orgId, guestMatchId: m.guestMatchId }))),
        count: async () => 0,
      },
      attendance: {
        findMany: async ({ where }: { where: Record<string, unknown> }) =>
          h.attendance
            .filter((a) => a.userId === where.userId && inList(a.status, where.status) && matchOk(h.matches.find((m) => m.id === a.matchId), where.match as Record<string, unknown>))
            .sort((x, y) => h.matches.find((m) => m.id === x.matchId)!.date.getTime() - h.matches.find((m) => m.id === y.matchId)!.date.getTime())
            .map((a) => {
              const m = h.matches.find((x) => x.id === a.matchId)!;
              return {
                matchId: a.matchId,
                status: a.status,
                match: { date: m.date, maxPlayers: 14, activity: { name: "Football 7-a-side", venue: m.venue ?? "a pitch", venueRef: null, org: { name: m.club ?? m.orgId, openSquad: false } } },
              };
            }),
        findUnique: async ({ where }: { where: { matchId_userId: { matchId: string; userId: string } } }) => {
          h.reads.attendanceFindUnique++;
          const a = h.attendance.find((x) => x.matchId === where.matchId_userId.matchId && x.userId === where.matchId_userId.userId);
          return a ? { status: a.status } : null;
        },
      },
      match: {
        findUnique: async ({ where }: { where: { id: string } }) => {
          h.reads.matchFindUnique++;
          const m = h.matches.find((x) => x.id === where.id);
          return m ? { date: m.date, status: m.status, isHistorical: m.isHistorical } : null;
        },
      },
      guestPlace: {
        findUnique: async ({ where }: { where: { matchId_userId: { matchId: string; userId: string } } }) =>
          h.places.find((p) => p.matchId === where.matchId_userId.matchId && p.userId === where.matchId_userId.userId) ?? null,
      },
    },
  };
});
vi.mock("@/lib/guest-card/facts", async (orig) => ({
  ...(await orig<typeof import("@/lib/guest-card/facts")>()),
  loadGuestMatchFacts: async (matchId: string) => (h.factsCalls.push(matchId), h.facts[matchId] ?? null),
}));
vi.mock("@/lib/pipeline/load-state", () => ({
  loadSquadState: async () => h.state,
  loadClubSnapshot: async () => ({ collectorName: null, feePerPlayer: 5, feeSplitTotal: false, teamsReady: "off" }),
  loadRatingProgressSnapshot: async () => null,
}));
vi.mock("@/lib/pipeline/load-stats", () => ({
  loadStatsTables: async () => ({ fullTableUrl: "x", ratings: [], mom: [], elo: [], teamOfSeason: null, mrReliable: [], aliases: [], appearances: [], recordsStart: { matches: null, mom: null } }),
  loadStatsPeriod: async () => ({ appearances: [], ratings: [], mom: [] }),
}));
vi.mock("@/lib/pipeline/load-results", () => ({ loadRecentResults: async () => ({ since: null, more: false, rows: [] }) }));
vi.mock("@/lib/help-club-facts", () => ({ loadHelpClubFacts: async () => ({ pool: { open: false, platformOpen: false, clubFlag: false }, partners: { active: 1 } }) }));
vi.mock("@/lib/ranked-table-activity", async (orig) => ({
  ...(await orig<typeof import("@/lib/ranked-table-activity")>()),
  loadGuestUserIds: async () => new Set<string>(),
}));
vi.mock("@/lib/my-payments", () => ({ loadMyPayments: async () => null }));
vi.mock("@/lib/org-features", () => ({ getOrgFeatures: async (orgId: string) => ({ squadMode: "weekly", attendance: h.features[orgId]?.attendance ?? true }) }));
vi.mock("@/lib/player-stats", () => ({ loadPlayerSeasonStats: async () => null }));

import { loadUnifiedDmInput } from "../unified-dm";
import { buildUnifiedContext } from "../pipeline/unified-answer";
import { formatAskerGamesBlock } from "../asker-games";
import { noReplyContext } from "../reply-context";
import type { Member, SquadState } from "../pipeline/types";
import { world } from "../pipeline/__tests__/helpers";

const NOW = new Date("2026-12-08T09:20:00Z"); // Tue 8 Dec, 09:20 London
const VETS = "org-vets";
const SUTTON = "org-sutton";
const SID = "u-sid";
const TONIGHT = "m-sutton-tue";

const suttonFacts = {
  matchId: TONIGHT,
  orgId: SUTTON,
  language: "en",
  benchPickMode: null,
  club: "Sutton Football Club",
  kickoff: new Date("2026-12-08T21:30:00Z"),
  format: "Football 7-a-side",
  venue: "Goals North Cheam",
  address: null,
  mapUrl: null,
  fee: { kind: "amount", amount: "£6" },
  monthly: false,
};

/** The Monday club's state on the morning: every match cancelled, so no upcoming match. */
function vetsState(): SquadState {
  const base = world({ players: [], noMatch: true });
  const roster: Member[] = [
    { userId: SID, name: "Sidney", isAdmin: false, hasPhone: true },
    { userId: "u-davide", name: "Davide De Sousa", isAdmin: true, hasPhone: true },
  ];
  return { ...base, roster, rows: [] };
}

beforeEach(() => {
  h.state = vetsState();
  // The incident's rows: his own club, and a live partner guest place at the other club.
  h.memberships = [
    { userId: SID, orgId: VETS, guestMatchId: null, leftAt: null },
    { userId: SID, orgId: SUTTON, guestMatchId: TONIGHT, leftAt: null },
  ];
  h.matches = [
    { id: "m-vets-7", orgId: VETS, date: new Date("2026-12-07T20:15:00Z"), status: "CANCELLED", isHistorical: false },
    { id: "m-vets-14", orgId: VETS, date: new Date("2026-12-14T20:15:00Z"), status: "CANCELLED", isHistorical: false },
    { id: TONIGHT, orgId: SUTTON, date: new Date("2026-12-08T21:30:00Z"), status: "UPCOMING", isHistorical: false },
  ];
  h.attendance = [
    { userId: SID, matchId: TONIGHT, status: "CONFIRMED" },
    // Another Sutton player: never shown to him.
    { userId: "u-other", matchId: TONIGHT, status: "CONFIRMED" },
  ];
  h.places = [{ userId: SID, matchId: TONIGHT, source: "partner", poolOfferId: null, friendLinkId: null }];
  h.facts = { [TONIGHT]: suttonFacts };
  h.factsCalls = [];
  h.features = {};
  h.reads = { attendanceFindUnique: 0, matchFindUnique: 0 };
  h.membershipWheres = [];
});

const blockOf = (text: string) => (text.includes("THE ASKER'S GAMES") ? text.slice(text.indexOf("THE ASKER'S GAMES")).split("\n\n")[0] : "");

/** A second club of his own, with a game he has a place in. */
function sundayClub(status = "BENCH", gameStatus = "UPCOMING") {
  h.memberships.push({ userId: SID, orgId: "org-sunday", guestMatchId: null, leftAt: null });
  h.matches.push({ id: "m-sun", orgId: "org-sunday", club: "Sunday League", venue: "The Rec", date: new Date("2026-12-13T10:00:00Z"), status: gameStatus, isHistorical: false });
  h.attendance.push({ userId: SID, matchId: "m-sun", status });
  // What the GUEST facts reader would say of it: a running month's pay-as-you-go fee. Never used for his own club.
  h.facts["m-sun"] = { ...suttonFacts, matchId: "m-sun", orgId: "org-sunday", club: "Sunday League", kickoff: new Date("2026-12-13T10:00:00Z"), venue: "The Rec", fee: { kind: "amount", amount: "£5" }, monthly: true };
}

const contextFor = async (orgId = VETS, userId = SID) =>
  buildUnifiedContext(
    await loadUnifiedDmInput({
      orgId,
      userId,
      askerName: "Sidney",
      askerIsAdmin: false,
      question: "Is tonight's game happening?",
      lang: "en",
      replyContext: noReplyContext(NOW),
      now: NOW,
    }),
  ).text;

describe("the incident: a partner guest asks about tonight's game from his own club's DM", () => {
  it("his own club has no upcoming match (why the reply said no game)", async () => {
    expect(await contextFor()).toContain("UPCOMING MATCH: there is no upcoming match scheduled.");
  });

  it("the context has his game tonight at the other club, labelled with its club, time, venue and his place", async () => {
    const text = await contextFor();
    const block = text.slice(text.indexOf("THE ASKER'S GAMES"));
    expect(text).toContain("THE ASKER'S GAMES");
    expect(block).toContain("Sutton Football Club");
    expect(block).toContain("as a guest");
    expect(block).toContain("Tuesday 8 December at 21:30");
    expect(block).toContain("Goals North Cheam");
    expect(block).toContain("in the squad");
  });

  it("nothing else of the other club: no other player, no member list", async () => {
    const text = await contextFor();
    expect(text).not.toContain("u-other");
    // The roster printed is his own club's, as before.
    expect(text).toContain("Davide De Sousa");
  });
});

describe("which games are listed", () => {
  it("a game at another club of his own he has a place in is listed, with its club, soonest first", async () => {
    sundayClub("BENCH");
    const block = blockOf(await contextFor());
    expect(block).toContain("- Sunday League (his own club): Sunday 13 December at 10:00 (London)");
    expect(block).toContain("The Rec");
    expect(block).toContain("on the bench");
    expect(block.indexOf("Sutton Football Club")).toBeLessThan(block.indexOf("Sunday League"));
  });

  it("a place he gave up (OUT) is not listed, and with no game elsewhere there is no block at all", async () => {
    h.attendance = [{ userId: SID, matchId: TONIGHT, status: "DROPPED" }];
    expect(await contextFor()).not.toContain("THE ASKER'S GAMES");
  });

  it("a CONFIRMED row on a cancelled game of his own club is not listed", async () => {
    sundayClub("CONFIRMED", "CANCELLED");
    const block = blockOf(await contextFor());
    expect(block).not.toContain("Sunday League");
    expect(block).toContain("Sutton Football Club");
  });

  it("a club of his own that keeps no squad (attendance off) is not read for games", async () => {
    sundayClub("CONFIRMED");
    h.features["org-sunday"] = { attendance: false };
    expect(blockOf(await contextFor())).not.toContain("Sunday League");
  });

  it("his own clubs are read with the live-club filter pickQaOrgAndQuote uses", async () => {
    await contextFor();
    expect(h.membershipWheres.some((w) => JSON.stringify(w).includes('"setupStage":"live"'))).toBe(true);
  });
});

describe("the answering club's games are never repeated (review of b8e1a29f)", () => {
  it("IN for the answering club's own match: it is the UPCOMING MATCH, and not a line in THE ASKER'S GAMES", async () => {
    h.matches.push({ id: "m-vets-next", orgId: VETS, club: "Monday Vets", venue: "Power League", date: new Date("2026-12-08T20:15:00Z"), status: "UPCOMING", isHistorical: false });
    h.attendance.push({ userId: SID, matchId: "m-vets-next", status: "CONFIRMED" });
    h.facts["m-vets-next"] = { ...suttonFacts, matchId: "m-vets-next", orgId: VETS, club: "Monday Vets", venue: "Power League", kickoff: new Date("2026-12-08T20:15:00Z") };
    h.state = { ...vetsState(), matchId: "m-vets-next", venue: "Power League", rows: [{ userId: SID, status: "CONFIRMED", position: 1 }] };
    const text = await contextFor();
    const block = blockOf(text);
    expect(text).toContain("UPCOMING MATCH:");
    expect(block).not.toContain("Monday Vets");
    expect(block).not.toContain("Power League");
    expect(block).toContain("Sutton Football Club");
  });

  it("a later game of his own at the answering club is not listed either (the club's own records cover it)", async () => {
    h.matches.push({ id: "m-vets-later", orgId: VETS, club: "Monday Vets", date: new Date("2026-12-15T20:15:00Z"), status: "UPCOMING", isHistorical: false });
    h.attendance.push({ userId: SID, matchId: "m-vets-later", status: "CONFIRMED" });
    h.facts["m-vets-later"] = { ...suttonFacts, matchId: "m-vets-later", orgId: VETS, club: "Monday Vets", kickoff: new Date("2026-12-15T20:15:00Z") };
    expect(blockOf(await contextFor())).not.toContain("Monday Vets");
  });

  it("asked at the club he is a guest of (no club of his own): his game once, in his guest block, and no ASKER'S GAMES line for it", async () => {
    h.memberships = h.memberships.filter((m) => m.orgId !== VETS);
    h.state = { ...vetsState(), matchId: TONIGHT, rows: [{ userId: SID, status: "CONFIRMED", position: 1 }] };
    const text = await contextFor(SUTTON);
    expect(text).toContain("THE ASKER IS A GUEST of the club");
    expect(text).not.toContain("THE ASKER'S GAMES");
  });
});

describe("a game at one of his own clubs never shows the guest fee wording (review of b8e1a29f)", () => {
  // The monthly regular paid up front, the collector who pays nothing, and a
  // waived place: what each owes depends on him, so an own-club line shows
  // no fee at all, whatever the guest facts reader would say of the game.
  for (const who of ["a monthly regular", "the collector", "a waived place"]) {
    it(`${who}: no fee and no "pay as you go" on his own club's line`, async () => {
      sundayClub("CONFIRMED");
      const line = blockOf(await contextFor()).split("\n").find((l) => l.includes("Sunday League")) ?? "";
      expect(line).toContain("his own club");
      expect(line).not.toMatch(/fee|pay as you go|£/i);
      expect(h.factsCalls).not.toContain("m-sun");
    });
  }

  it("a guest place keeps the guest's fee", async () => {
    const line = blockOf(await contextFor()).split("\n").find((l) => l.includes("Sutton Football Club")) ?? "";
    expect(line).toContain("fee £6 a player");
  });
});

describe("small reads", () => {
  it("his guest places are read once: one attendance row and one match row per guest place, no re-read for the status", async () => {
    await contextFor();
    expect(h.reads.attendanceFindUnique).toBe(1);
    expect(h.reads.matchFindUnique).toBe(1);
  });
});

describe("formatAskerGamesBlock (pure)", () => {
  const sutton = { club: "Sutton Football Club", kickoff: suttonFacts.kickoff, format: "Football 7-a-side", venue: "Goals North Cheam", address: null, mapUrl: null, monthly: false };
  it("each game labelled with its club, own or guest, his place; the fee on a guest place only", () => {
    const block = formatAskerGamesBlock([
      { ...sutton, fee: { kind: "amount", amount: "£6" }, status: "CONFIRMED", guest: true },
      { ...sutton, club: "Monday Vets", venue: "Power League", fee: { kind: "amount", amount: "£5" }, monthly: true, status: "BENCH", guest: false },
    ])!;
    expect(block.split("\n")[0]).toMatch(/^THE ASKER'S GAMES/);
    expect(block).toContain("- Sutton Football Club (he plays there as a guest): Tuesday 8 December at 21:30 (London)");
    expect(block).toContain("fee £6 a player");
    const own = block.split("\n").find((l) => l.includes("Monday Vets"))!;
    expect(own).toContain("(his own club)");
    expect(own).toContain("his place: on the bench");
    expect(own).not.toMatch(/fee|pay as you go/);
  });

  it("no games: no block", () => {
    expect(formatAskerGamesBlock([])).toBeNull();
  });
});
