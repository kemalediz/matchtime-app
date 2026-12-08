/**
 * The pool's and a partner guest's join post, after the teams were made
 * (Sutton FC, 8 Dec 2026: "Liam ... has joined the squad" at 18:05, teams
 * made at 17:54 with 12, and nobody was told he had no team).
 */
import { describe, it, expect } from "vitest";
import { guestNoticeTexts, joinerVerdict, withUnassignedLine, type UnassignedJoinerDb } from "../unassigned-joiner";
import { poolGuestGroupNotice } from "../pool/offer-copy";

const NOW = new Date("2026-12-08T18:05:00Z");
const KICKOFF = new Date("2026-12-08T21:30:00Z");

function fakeDb(
  status: string | null,
  sheet: string[],
  o: { fail?: boolean; date?: Date; matchStatus?: string; listAnnouncer?: string | null } = {},
): UnassignedJoinerDb {
  return {
    attendance: {
      findUnique: async () => {
        if (o.fail) throw new Error("db down");
        return status ? { status } : null;
      },
    },
    teamAssignment: { findMany: async () => sheet.map((userId) => ({ userId })) },
    match: {
      findUnique: async () => ({
        date: o.date ?? KICKOFF,
        status: o.matchStatus ?? "TEAMS_GENERATED",
        activity: { org: { listAnnouncer: o.listAnnouncer ?? null } },
      }),
    },
  };
}

const onNoTeam = async (db: UnassignedJoinerDb) => (await joinerVerdict(db, "m", "liam", NOW)).onNoTeam;

describe("joinerVerdict", () => {
  it("confirmed, teams made, not on the sheet, before kick-off: on no team", async () => {
    expect(await onNoTeam(fakeDb("CONFIRMED", ["a", "b"]))).toBe(true);
  });
  it("on the sheet (seated in a dropped player's slot): no", async () => {
    expect(await onNoTeam(fakeDb("CONFIRMED", ["a", "liam"]))).toBe(false);
  });
  it("no teams yet: no", async () => {
    expect(await onNoTeam(fakeDb("CONFIRMED", []))).toBe(false);
  });
  it("on the bench: no", async () => {
    expect(await onNoTeam(fakeDb("BENCH", ["a"]))).toBe(false);
  });
  it("after kick-off: no", async () => {
    expect(await onNoTeam(fakeDb("CONFIRMED", ["a"], { date: new Date("2026-12-08T18:00:00Z") }))).toBe(false);
  });
  it("a COMPLETED match: no", async () => {
    expect(await onNoTeam(fakeDb("CONFIRMED", ["a"], { matchStatus: "COMPLETED" }))).toBe(false);
  });
  it("says whether the organisers announce the list", async () => {
    expect((await joinerVerdict(fakeDb("CONFIRMED", ["a"], { listAnnouncer: "organisers" }), "m", "liam", NOW)).organisersAnnounce).toBe(true);
    expect((await joinerVerdict(fakeDb("CONFIRMED", ["a"]), "m", "liam", NOW)).organisersAnnounce).toBe(false);
  });
  it("a failed read is no, never a throw", async () => {
    expect(await onNoTeam(fakeDb("CONFIRMED", ["a"], { fail: true }))).toBe(false);
  });
});

describe("guestNoticeTexts: where the line goes", () => {
  const LINE = "Liam isn't on a team yet. Organisers: tag me with 'remake the teams' to include them.";
  it("MatchTime announces the list (Sutton): both texts carry it", () => {
    const out = guestNoticeTexts({ hq: "HQ", group: "GROUP" }, "en", "Liam K", { onNoTeam: true, organisersAnnounce: false });
    expect(out).toEqual({ hq: `HQ\n\n${LINE}`, group: `GROUP\n\n${LINE}` });
  });
  it("the organisers announce (FNF): only the organisers' words carry it, never the players' group", () => {
    const out = guestNoticeTexts({ hq: "HQ", group: "GROUP" }, "en", "Liam K", { onNoTeam: true, organisersAnnounce: true });
    expect(out).toEqual({ hq: `HQ\n\n${LINE}`, group: "GROUP" });
  });
  it("on a team: neither", () => {
    expect(guestNoticeTexts({ hq: "HQ", group: "GROUP" }, "en", "Liam K", { onNoTeam: false, organisersAnnounce: false })).toEqual({ hq: "HQ", group: "GROUP" });
  });
});

describe("withUnassignedLine: the live post", () => {
  const post = poolGuestGroupNotice("en", { name: "Liam K", day: "Mon 8 Dec, 21:30", kind: "in", organiserPicks: false });

  it("no team: the join post, then the one line", () => {
    expect(withUnassignedLine(post, "en", "Liam K", true)).toBe(
      `${post}\n\nLiam isn't on a team yet. Organisers: tag me with 'remake the teams' to include them.`,
    );
  });
  it("Turkish", () => {
    const tr = poolGuestGroupNotice("tr", { name: "Liam K", day: "Pzt 8 Ara, 21:30", kind: "in", organiserPicks: false });
    expect(withUnassignedLine(tr, "tr", "Liam K", true)).toBe(
      `${tr}\n\nLiam henüz bir takımda değil. Organizatörler: onu da eklemem için beni etiketleyip 'takımları yeniden kur' yazın.`,
    );
  });
  it("on a team, or no teams: the post exactly as before", () => {
    expect(withUnassignedLine(post, "en", "Liam K", false)).toBe(post);
  });
});

describe("matchPageUnassignedIds: the match page", () => {
  const m = (status: string) => ({
    status,
    attendances: [
      { userId: "a", status: "CONFIRMED", position: 1 },
      { userId: "liam", status: "CONFIRMED", position: 2 },
      { userId: "ben", status: "BENCH", position: 3 },
    ],
    teamAssignments: [{ userId: "a", team: "RED" }],
  });
  it("before the game: the confirmed player on neither side", async () => {
    const { matchPageUnassignedIds } = await import("../unassigned-joiner");
    expect(matchPageUnassignedIds(m("TEAMS_GENERATED"))).toEqual(["liam"]);
  });
  it("a COMPLETED match shows nobody", async () => {
    const { matchPageUnassignedIds } = await import("../unassigned-joiner");
    expect(matchPageUnassignedIds(m("COMPLETED"))).toEqual([]);
  });
});
