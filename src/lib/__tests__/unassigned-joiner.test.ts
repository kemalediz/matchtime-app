/**
 * The pool's and a partner guest's join post, after the teams were made
 * (Sutton FC, 8 Dec 2026: "Liam ... has joined the squad" at 18:05, teams
 * made at 17:54 with 12, and nobody was told he had no team).
 */
import { describe, it, expect } from "vitest";
import { confirmedOnNoTeam, withUnassignedLine, type UnassignedJoinerDb } from "../unassigned-joiner";
import { poolGuestGroupNotice } from "../pool/offer-copy";

function fakeDb(status: string | null, sheet: string[], fail = false): UnassignedJoinerDb {
  return {
    attendance: {
      findUnique: async () => {
        if (fail) throw new Error("db down");
        return status ? { status } : null;
      },
    },
    teamAssignment: { findMany: async () => sheet.map((userId) => ({ userId })) },
  };
}

describe("confirmedOnNoTeam", () => {
  it("confirmed, teams made, not on the sheet: yes", async () => {
    expect(await confirmedOnNoTeam(fakeDb("CONFIRMED", ["a", "b"]), "m", "liam")).toBe(true);
  });
  it("on the sheet (a replacement who inherited a slot): no", async () => {
    expect(await confirmedOnNoTeam(fakeDb("CONFIRMED", ["a", "liam"]), "m", "liam")).toBe(false);
  });
  it("no teams yet: no", async () => {
    expect(await confirmedOnNoTeam(fakeDb("CONFIRMED", []), "m", "liam")).toBe(false);
  });
  it("on the bench: no", async () => {
    expect(await confirmedOnNoTeam(fakeDb("BENCH", ["a"]), "m", "liam")).toBe(false);
  });
  it("a failed read is no, never a throw", async () => {
    expect(await confirmedOnNoTeam(fakeDb("CONFIRMED", ["a"], true), "m", "liam")).toBe(false);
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
