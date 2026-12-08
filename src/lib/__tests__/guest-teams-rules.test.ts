/**
 * THE GUEST'S TEAM SHEET BY DM (Kemal, 8 Dec 2026): the pure rule.
 *
 * A guest is not in the club's group, so the team sheet and its changes
 * must reach him by DM. On 8 Dec a guest's match-day DM went at 17:00 with
 * no team; the teams were made at 18:48 and nothing followed.
 *
 * - The match-day DM has not gone yet and teams exist: the team is folded
 *   into it (no separate follow-up).
 * - It has gone: a follow-up, keyed by a fingerprint of his side and the
 *   sheet, once per fingerprint.
 * - At most one per 15 minutes per guest (a fold counts), so remakes do not
 *   spam him; the latest sheet wins on the next poll.
 * - Never without teams. The window (live game, quiet hours, kickoff) is
 *   guestMatchdayDue's, tested in guest-matchday-rules.test.ts.
 */
import { describe, expect, it } from "vitest";
import {
  GUEST_TEAMS_MIN_GAP_MS,
  GUEST_TEAMS_SETTLE_MS,
  decideGuestTeams,
  fingerprintOfGuestTeamsKey,
  groupShownTeams,
  guestTeamsFingerprint,
  guestTeamsKey,
  guestTeamsPrefix,
} from "../guest-matchday-rules";

const SHEET = [
  { userId: "cem", team: "RED" },
  { userId: "bob", team: "YELLOW" },
  { userId: "ali", team: "RED" },
];
const L = ["Red", "Yellow"] as const;
const NOW = new Date("2026-12-08T19:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

describe("groupShownTeams: the players' group's own rule", () => {
  it("teams exist, no proposal: shown", () => {
    expect(groupShownTeams({ assignments: 14, proposalState: null, organisersAnnounce: false })).toBe(true);
  });
  it("a proposal approved with YES: shown", () => {
    expect(groupShownTeams({ assignments: 14, proposalState: "approved", organisersAnnounce: false })).toBe(true);
  });
  it("a proposal still waiting for YES (or set aside): not shown", () => {
    for (const st of ["proposed", "uneven-asked", "set-aside"]) {
      expect(groupShownTeams({ assignments: 14, proposalState: st, organisersAnnounce: false })).toBe(false);
    }
  });
  it("no teams: not shown", () => {
    expect(groupShownTeams({ assignments: 0, proposalState: null, organisersAnnounce: false })).toBe(false);
  });
  it("the organisers announce the teams: MatchTime never shows the group a sheet", () => {
    expect(groupShownTeams({ assignments: 14, proposalState: "approved", organisersAnnounce: true })).toBe(false);
  });
});

describe("guestTeamsFingerprint", () => {
  it("is stable whatever the order of the rows", () => {
    expect(guestTeamsFingerprint("cem", SHEET, L)).toBe(guestTeamsFingerprint("cem", [...SHEET].reverse(), L));
    expect(guestTeamsFingerprint("cem", SHEET, L)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("changes when his side changes", () => {
    const moved = SHEET.map((r) => (r.userId === "cem" ? { ...r, team: "YELLOW" } : r));
    expect(guestTeamsFingerprint("cem", moved, L)).not.toBe(guestTeamsFingerprint("cem", SHEET, L));
  });

  it("changes when someone else on the sheet changes (a swap, a new name)", () => {
    const swapped = SHEET.map((r) => (r.userId === "bob" ? { ...r, team: "RED" } : r.userId === "ali" ? { ...r, team: "YELLOW" } : r));
    expect(guestTeamsFingerprint("cem", swapped, L)).not.toBe(guestTeamsFingerprint("cem", SHEET, L));
    expect(guestTeamsFingerprint("cem", [...SHEET, { userId: "dan", team: "YELLOW" }], L)).not.toBe(guestTeamsFingerprint("cem", SHEET, L));
  });

  it("changes when the team names change", () => {
    expect(guestTeamsFingerprint("cem", SHEET, ["Bibs", "Shirts"])).not.toBe(guestTeamsFingerprint("cem", SHEET, L));
  });

  it("is his: two guests on one sheet have different fingerprints", () => {
    expect(guestTeamsFingerprint("cem", SHEET, L)).not.toBe(guestTeamsFingerprint("bob", SHEET, L));
  });
});

describe("keys", () => {
  it("<matchId>:guest-teams:<userId>:<fingerprint>:<n>", () => {
    expect(guestTeamsKey("m1", "cem", "abc", 2)).toBe("m1:guest-teams:cem:abc:2");
    expect(guestTeamsKey("m1", "cem", "abc", 1).startsWith(guestTeamsPrefix("m1", "cem"))).toBe(true);
    // Another guest's prefix never matches his keys ("cem" vs "cemal").
    expect(guestTeamsKey("m1", "cemal", "abc", 1).startsWith(guestTeamsPrefix("m1", "cem"))).toBe(false);
    expect(fingerprintOfGuestTeamsKey("m1:guest-teams:cem:abc:2", "m1", "cem")).toBe("abc");
    expect(fingerprintOfGuestTeamsKey("m1:guest-teams:cemal:abc:2", "m1", "cem")).toBeNull();
  });
});

describe("decideGuestTeams", () => {
  const base = {
    groupShown: true,
    matchdaySent: true,
    matchId: "m1",
    userId: "cem",
    fingerprint: "fp2",
    sent: [] as Array<{ key: string; createdAt: Date }>,
    teamsChangedAt: ago(10) as Date | null,
    now: NOW,
  };
  const row = (fp: string, min: number, n = 1) => ({ key: `m1:guest-teams:cem:${fp}:${n}`, createdAt: ago(min) });

  it("the group has not been shown these teams: nothing, and nothing folded", () => {
    expect(decideGuestTeams({ ...base, groupShown: false })).toBe("none");
    expect(decideGuestTeams({ ...base, groupShown: false, matchdaySent: false })).toBe("none");
  });

  it("the match-day DM has not gone and the group has the teams: fold them into it", () => {
    expect(decideGuestTeams({ ...base, matchdaySent: false })).toBe("fold");
  });

  it("the match-day DM has gone: a follow-up for a sheet he has not had", () => {
    expect(decideGuestTeams(base)).toBe("follow-up");
  });

  it("his newest sheet is this one: not again", () => {
    expect(decideGuestTeams({ ...base, sent: [row("fp2", 60)] })).toBe("none");
  });

  it("A, then B, then A: A goes again (compared with his newest, not any he ever had)", () => {
    expect(decideGuestTeams({ ...base, sent: [row("fp2", 90, 1), row("fp1", 40, 2)] })).toBe("follow-up");
  });

  it("a changed sheet: again, once 15 minutes have passed since his last one", () => {
    expect(decideGuestTeams({ ...base, sent: [row("fp1", 16)] })).toBe("follow-up");
    expect(decideGuestTeams({ ...base, sent: [row("fp1", 15)] })).toBe("follow-up");
    expect(decideGuestTeams({ ...base, sent: [row("fp1", 5)] })).toBe("wait");
    expect(GUEST_TEAMS_MIN_GAP_MS).toBe(15 * 60_000);
  });

  it("the gap is measured from his newest one", () => {
    expect(decideGuestTeams({ ...base, sent: [row("fp0", 90, 1), row("fp1", 3, 2)] })).toBe("wait");
  });

  it("settle: the sheet changed less than 3 minutes ago waits; unchanged for 3 minutes goes", () => {
    expect(GUEST_TEAMS_SETTLE_MS).toBe(3 * 60_000);
    expect(decideGuestTeams({ ...base, teamsChangedAt: ago(1) })).toBe("wait");
    expect(decideGuestTeams({ ...base, teamsChangedAt: ago(3) })).toBe("follow-up");
    // Unknown (a sheet made before the column existed): settled.
    expect(decideGuestTeams({ ...base, teamsChangedAt: null })).toBe("follow-up");
  });

  it("the fold does not wait to settle (his match-day DM goes on time)", () => {
    expect(decideGuestTeams({ ...base, matchdaySent: false, teamsChangedAt: ago(0) })).toBe("fold");
  });
});

describe("teamsShownMarkOf (the folded DM's marker, written by due-posts on claim)", () => {
  it("a match-day DM carrying the sheet: its guest-teams key, match and guest", async () => {
    const { teamsShownMarkOf, GUEST_TEAMS_SHOWN_KIND } = await import("../guest-matchday-rules");
    expect(GUEST_TEAMS_SHOWN_KIND).toBe("guest-teams-shown");
    expect(teamsShownMarkOf({ kind: "dm", key: "m1:guest-matchday:cem", matchId: "m1", targetUser: "cem", teamsShown: { key: "m1:guest-teams:cem:abc" } })).toEqual({
      key: "m1:guest-teams:cem:abc",
      matchId: "m1",
      targetUser: "cem",
    });
  });

  it("anything else: null (no marker, a malformed one, or a key for another match)", async () => {
    const { teamsShownMarkOf } = await import("../guest-matchday-rules");
    expect(teamsShownMarkOf({ kind: "dm", key: "k", matchId: "m1" })).toBeNull();
    expect(teamsShownMarkOf({ kind: "dm", key: "k", matchId: "m1", teamsShown: { key: 5 } })).toBeNull();
    expect(teamsShownMarkOf({ kind: "dm", key: "k", matchId: "m1", teamsShown: { key: "m2:guest-teams:cem:abc" } })).toBeNull();
    expect(teamsShownMarkOf({ kind: "dm", key: "k", teamsShown: { key: "m1:guest-teams:cem:abc" } })).toBeNull();
  });
});
