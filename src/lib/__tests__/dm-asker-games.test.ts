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
 * The fix is the CONTEXT: THE ASKER'S GAMES, every game still to come in
 * which he has a place, at every club, each labelled with its club
 * (`asker-games.ts`), and only his own place: nobody else of the other club.
 *
 * The db is a fake holding exactly the incident's rows (made-up ids and
 * people); the game facts loader is stubbed; `liveGuestGames`, the DM input
 * loader and the context builder are the real code. No model call, $0.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Mem = { userId: string; orgId: string; guestMatchId: string | null; leftAt: Date | null };
type Att = { userId: string; matchId: string; status: string };
type Mt = { id: string; orgId: string; date: Date; status: string; isHistorical: boolean };

const h = vi.hoisted(() => ({
  memberships: [] as Mem[],
  attendance: [] as Att[],
  matches: [] as Mt[],
  places: [] as Array<{ userId: string; matchId: string; source: string; poolOfferId: string | null; friendLinkId: string | null }>,
  state: null as unknown,
  facts: {} as Record<string, unknown>,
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
        findMany: async ({ where }: { where: Record<string, unknown> }) =>
          h.memberships
            .filter((m) => m.userId === where.userId && (where.leftAt === undefined || m.leftAt === where.leftAt) && inList(m.guestMatchId, where.guestMatchId))
            .map((m) => ({ orgId: m.orgId, guestMatchId: m.guestMatchId })),
        count: async () => 0,
      },
      attendance: {
        findMany: async ({ where }: { where: Record<string, unknown> }) =>
          h.attendance
            .filter((a) => a.userId === where.userId && inList(a.status, where.status) && matchOk(h.matches.find((m) => m.id === a.matchId), where.match as Record<string, unknown>))
            .sort((x, y) => h.matches.find((m) => m.id === x.matchId)!.date.getTime() - h.matches.find((m) => m.id === y.matchId)!.date.getTime())
            .map((a) => ({ matchId: a.matchId, status: a.status })),
        findUnique: async ({ where }: { where: { matchId_userId: { matchId: string; userId: string } } }) => {
          const a = h.attendance.find((x) => x.matchId === where.matchId_userId.matchId && x.userId === where.matchId_userId.userId);
          return a ? { status: a.status } : null;
        },
      },
      match: {
        findUnique: async ({ where }: { where: { id: string } }) => {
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
  loadGuestMatchFacts: async (matchId: string) => h.facts[matchId] ?? null,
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
vi.mock("@/lib/org-features", () => ({ getOrgFeatures: async () => ({ squadMode: "weekly" }) }));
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
});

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
  it("a game at one of his own clubs he is IN for is listed too, with its club", async () => {
    h.memberships.push({ userId: SID, orgId: "org-sunday", guestMatchId: null, leftAt: null });
    h.matches.push({ id: "m-sun", orgId: "org-sunday", date: new Date("2026-12-13T10:00:00Z"), status: "UPCOMING", isHistorical: false });
    h.attendance.push({ userId: SID, matchId: "m-sun", status: "BENCH" });
    h.facts["m-sun"] = { ...suttonFacts, matchId: "m-sun", orgId: "org-sunday", club: "Sunday League", kickoff: new Date("2026-12-13T10:00:00Z"), venue: "The Rec" };
    const text = await contextFor();
    const block = text.slice(text.indexOf("THE ASKER'S GAMES"));
    expect(block).toContain("Sunday League");
    expect(block).toContain("on the bench");
    // Soonest first.
    expect(block.indexOf("Sutton Football Club")).toBeLessThan(block.indexOf("Sunday League"));
  });

  it("a place he gave up (OUT) or a game already played is not listed", async () => {
    h.attendance = [{ userId: SID, matchId: TONIGHT, status: "DROPPED" }];
    const text = await contextFor();
    expect(text).toContain("THE ASKER'S GAMES: he has no place in any game still to come");
    expect(text.slice(text.indexOf("THE ASKER'S GAMES"))).not.toContain("Sutton Football Club");
  });

  it("asked at the club he is a guest of (no club of his own): his game once, not twice", async () => {
    h.memberships = h.memberships.filter((m) => m.orgId !== VETS);
    h.state = { ...vetsState(), matchId: TONIGHT, rows: [{ userId: SID, status: "CONFIRMED", position: 1 }] };
    const text = await contextFor(SUTTON);
    expect(text).toContain("THE ASKER IS A GUEST of the club");
    expect(text.match(/Goals North Cheam/g)?.length ?? 0).toBeLessThanOrEqual(2); // the upcoming match line + his guest block
    expect(text).not.toMatch(/THE ASKER'S GAMES[^\n]*\n- Sutton Football Club/);
  });
});

describe("formatAskerGamesBlock (pure)", () => {
  it("each game labelled with its club, own or guest, his place, and the facts of his game only", () => {
    const block = formatAskerGamesBlock([
      { facts: suttonFacts as never, status: "CONFIRMED", guest: true },
      { facts: { ...suttonFacts, club: "Monday Vets", venue: "Power League", fee: { kind: "free" } } as never, status: "BENCH", guest: false },
    ]);
    expect(block.split("\n")[0]).toMatch(/^THE ASKER'S GAMES/);
    expect(block).toContain("- Sutton Football Club (he plays there as a guest): Tuesday 8 December at 21:30 (London)");
    expect(block).toContain("- Monday Vets (his own club):");
    expect(block).toContain("his place: on the bench");
    expect(block).toContain("fee £6 a player");
  });

  it("no games: says so", () => {
    expect(formatAskerGamesBlock([])).toBe("THE ASKER'S GAMES: he has no place in any game still to come, at any club.");
  });
});
