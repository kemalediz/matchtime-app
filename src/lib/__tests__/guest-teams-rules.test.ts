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
  decideGuestTeams,
  guestTeamsFingerprint,
  guestTeamsKey,
  guestTeamsPrefix,
} from "../guest-matchday-rules";

const SHEET = [
  { userId: "cem", team: "RED" },
  { userId: "bob", team: "YELLOW" },
  { userId: "ali", team: "RED" },
];
const NOW = new Date("2026-12-08T19:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

describe("guestTeamsFingerprint", () => {
  it("is stable whatever the order of the rows", () => {
    expect(guestTeamsFingerprint("cem", SHEET)).toBe(guestTeamsFingerprint("cem", [...SHEET].reverse()));
    expect(guestTeamsFingerprint("cem", SHEET)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("changes when his side changes", () => {
    const moved = SHEET.map((r) => (r.userId === "cem" ? { ...r, team: "YELLOW" } : r));
    expect(guestTeamsFingerprint("cem", moved)).not.toBe(guestTeamsFingerprint("cem", SHEET));
  });

  it("changes when someone else on the sheet changes (a swap, a new name)", () => {
    const swapped = SHEET.map((r) => (r.userId === "bob" ? { ...r, team: "RED" } : r.userId === "ali" ? { ...r, team: "YELLOW" } : r));
    expect(guestTeamsFingerprint("cem", swapped)).not.toBe(guestTeamsFingerprint("cem", SHEET));
    expect(guestTeamsFingerprint("cem", [...SHEET, { userId: "dan", team: "YELLOW" }])).not.toBe(guestTeamsFingerprint("cem", SHEET));
  });

  it("is his: two guests on one sheet have different fingerprints", () => {
    expect(guestTeamsFingerprint("cem", SHEET)).not.toBe(guestTeamsFingerprint("bob", SHEET));
  });
});

describe("keys", () => {
  it("<matchId>:guest-teams:<userId>:<fingerprint>", () => {
    expect(guestTeamsKey("m1", "cem", "abc")).toBe("m1:guest-teams:cem:abc");
    expect(guestTeamsKey("m1", "cem", "abc").startsWith(guestTeamsPrefix("m1", "cem"))).toBe(true);
    // Another guest's prefix never matches his keys ("cem" vs "cemal").
    expect(guestTeamsKey("m1", "cemal", "abc").startsWith(guestTeamsPrefix("m1", "cem"))).toBe(false);
  });
});

describe("decideGuestTeams", () => {
  const base = { matchdaySent: true, hasTeams: true, key: "m1:guest-teams:cem:fp2", sent: [] as Array<{ key: string; createdAt: Date }>, now: NOW };

  it("no teams: nothing, and nothing folded", () => {
    expect(decideGuestTeams({ ...base, hasTeams: false })).toBe("none");
    expect(decideGuestTeams({ ...base, hasTeams: false, matchdaySent: false })).toBe("none");
  });

  it("the match-day DM has not gone and teams exist: fold the team into it", () => {
    expect(decideGuestTeams({ ...base, matchdaySent: false })).toBe("fold");
  });

  it("the match-day DM has gone: a follow-up for a sheet he has not had", () => {
    expect(decideGuestTeams(base)).toBe("follow-up");
  });

  it("this sheet already went (or was folded in): not again", () => {
    expect(decideGuestTeams({ ...base, sent: [{ key: base.key, createdAt: ago(60) }] })).toBe("none");
  });

  it("a changed sheet: again, once 15 minutes have passed since his last one", () => {
    expect(decideGuestTeams({ ...base, sent: [{ key: "m1:guest-teams:cem:fp1", createdAt: ago(16) }] })).toBe("follow-up");
    expect(decideGuestTeams({ ...base, sent: [{ key: "m1:guest-teams:cem:fp1", createdAt: ago(15) }] })).toBe("follow-up");
  });

  it("a remake inside 15 minutes waits; the latest sheet wins later", () => {
    expect(decideGuestTeams({ ...base, sent: [{ key: "m1:guest-teams:cem:fp1", createdAt: ago(5) }] })).toBe("wait");
    expect(GUEST_TEAMS_MIN_GAP_MS).toBe(15 * 60_000);
  });

  it("the gap is measured from his newest one", () => {
    const sent = [
      { key: "m1:guest-teams:cem:fp0", createdAt: ago(90) },
      { key: "m1:guest-teams:cem:fp1", createdAt: ago(3) },
    ];
    expect(decideGuestTeams({ ...base, sent })).toBe("wait");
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
