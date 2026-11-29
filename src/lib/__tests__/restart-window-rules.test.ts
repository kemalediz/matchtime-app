/**
 * The Pi auto-deploy's two questions to the app (scripts/pi-autodeploy.sh):
 *
 *   1. May the bot restart now? Not while a live club has a match kicking
 *      off within the next 2 hours, or one that kicked off in the last hour.
 *   2. Did the restarted bot come back? A heartbeat from a process that
 *      started after the restart.
 *
 * Pure rules, no database. The routes are tested in
 * src/app/api/whatsapp/restart-window/__tests__ and .../restart-health/__tests__.
 */
import { describe, expect, it } from "vitest";
import {
  RESTART_HOLD_AFTER_KICKOFF_MS,
  RESTART_HOLD_BEFORE_KICKOFF_MS,
  isLiveClubForRestart,
  restartHealthDecision,
  restartWindowDecision,
  restartWindowRange,
  type RestartWindowMatch,
} from "../restart-window-rules";

const MIN = 60_000;
const HOUR = 60 * MIN;
// Sunday 29 November 2026, 18:00 GMT (London = UTC in winter).
const NOW = new Date("2026-11-29T18:00:00.000Z");

const LIVE_ORG = {
  name: "Sutton FC",
  approvalStatus: "approved",
  dormantAt: null,
  billingStatus: "exempt",
  whatsappBotEnabled: true,
  whatsappGroupId: "120363000000000001@g.us",
};

function match(kickoff: Date, over: Partial<RestartWindowMatch> = {}, org: Partial<typeof LIVE_ORG> = {}): RestartWindowMatch {
  return { status: "UPCOMING", date: kickoff, org: { ...LIVE_ORG, ...org }, ...over };
}

const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

describe("restartWindowDecision: the window edges", () => {
  it("allows a restart when there are no matches at all", () => {
    expect(restartWindowDecision(NOW, [])).toEqual({ allowed: true, holds: [] });
  });

  it("holds exactly 2 hours before kickoff (the edge is inside the hold)", () => {
    const d = restartWindowDecision(NOW, [match(at(RESTART_HOLD_BEFORE_KICKOFF_MS))]);
    expect(d.allowed).toBe(false);
    expect(d.holds).toHaveLength(1);
  });

  it("allows a restart one minute before the 2 hour hold starts", () => {
    const d = restartWindowDecision(NOW, [match(at(2 * HOUR + MIN))]);
    expect(d.allowed).toBe(true);
  });

  it("holds at kickoff itself", () => {
    expect(restartWindowDecision(NOW, [match(NOW)]).allowed).toBe(false);
  });

  it("holds exactly 1 hour after kickoff (the edge is inside the hold)", () => {
    const d = restartWindowDecision(NOW, [match(at(-RESTART_HOLD_AFTER_KICKOFF_MS))]);
    expect(d.allowed).toBe(false);
  });

  it("allows a restart one minute after the 1 hour hold ends", () => {
    expect(restartWindowDecision(NOW, [match(at(-HOUR - MIN))]).allowed).toBe(true);
  });

  it("the hold constants are 2 hours before and 1 hour after", () => {
    expect(RESTART_HOLD_BEFORE_KICKOFF_MS).toBe(2 * HOUR);
    expect(RESTART_HOLD_AFTER_KICKOFF_MS).toBe(HOUR);
  });

  it("names the club and the London kickoff time of each hold", () => {
    const d = restartWindowDecision(NOW, [match(at(90 * MIN))]);
    expect(d.holds).toEqual([{ org: "Sutton FC", kickoff: "2026-11-29T19:30:00.000Z", kickoffLondon: "Sun 29 Nov 19:30" }]);
  });

  it("reads the London wall clock in summer time (BST)", () => {
    const summerNow = new Date("2026-07-01T18:00:00.000Z");
    const d = restartWindowDecision(summerNow, [match(new Date("2026-07-01T19:30:00.000Z"))]);
    // 19:30 UTC is 20:30 in London in July.
    expect(d.holds[0].kickoffLondon).toBe("Wed 1 Jul 20:30");
  });

  it("holds across the autumn clock change (instant maths, not wall clock)", () => {
    // 25 Oct 2026: clocks go back at 02:00 BST. A match at 01:30 GMT
    // (after the change) is 90 minutes after 00:00 GMT.
    const now = new Date("2026-10-25T00:00:00.000Z");
    const d = restartWindowDecision(now, [match(new Date("2026-10-25T01:30:00.000Z"))]);
    expect(d.allowed).toBe(false);
  });
});

describe("restartWindowDecision: which matches count", () => {
  it("ignores a cancelled match inside the window", () => {
    expect(restartWindowDecision(NOW, [match(at(30 * MIN), { status: "CANCELLED" })]).allowed).toBe(true);
  });

  it("still holds for a completed match that kicked off within the hour (post-match flows run then)", () => {
    expect(restartWindowDecision(NOW, [match(at(-30 * MIN), { status: "COMPLETED" })]).allowed).toBe(false);
  });

  it("holds for teams generated and teams published matches", () => {
    expect(restartWindowDecision(NOW, [match(at(30 * MIN), { status: "TEAMS_GENERATED" })]).allowed).toBe(false);
    expect(restartWindowDecision(NOW, [match(at(30 * MIN), { status: "TEAMS_PUBLISHED" })]).allowed).toBe(false);
  });

  it("ignores test and unlinked clubs: not approved, bot off, no group, dormant", () => {
    const soon = at(30 * MIN);
    const notLive = [
      match(soon, {}, { name: "Draft", approvalStatus: "draft" }),
      match(soon, {}, { name: "Pending", approvalStatus: "pending" }),
      match(soon, {}, { name: "Muted", whatsappBotEnabled: false }),
      match(soon, {}, { name: "No group", whatsappGroupId: null as unknown as string }),
      match(soon, {}, { name: "Dormant", dormantAt: new Date("2026-06-18") as unknown as null }),
    ];
    expect(restartWindowDecision(NOW, notLive)).toEqual({ allowed: true, holds: [] });
  });

  it("one live club in the window holds even when test clubs are there too", () => {
    const soon = at(30 * MIN);
    const d = restartWindowDecision(NOW, [match(soon, {}, { name: "Draft", approvalStatus: "draft" }), match(soon)]);
    expect(d.allowed).toBe(false);
    expect(d.holds.map((h) => h.org)).toEqual(["Sutton FC"]);
  });
});

describe("isLiveClubForRestart", () => {
  it("is the clubs the Pi serves: operational, bot on, linked to a group", () => {
    expect(isLiveClubForRestart(LIVE_ORG)).toBe(true);
    expect(isLiveClubForRestart({ ...LIVE_ORG, approvalStatus: "suspended" })).toBe(false);
  });

  it("a billing-paused club does not hold a restart while billing is on", () => {
    expect(isLiveClubForRestart({ ...LIVE_ORG, billingStatus: "paused" }, { BILLING_ENABLED: "1" })).toBe(false);
    expect(isLiveClubForRestart({ ...LIVE_ORG, billingStatus: "paused" }, {})).toBe(true);
  });
});

describe("restartWindowRange: the database read is bounded to the window", () => {
  it("is [now - 1h, now + 2h]", () => {
    expect(restartWindowRange(NOW)).toEqual({ from: at(-HOUR), to: at(2 * HOUR) });
  });
});

describe("restartHealthDecision", () => {
  it("is healthy once at least one club reported from the new process", () => {
    expect(restartHealthDecision({ expected: 3, reported: 1 })).toEqual({ healthy: true, verified: true, expected: 3, reported: 1 });
  });

  it("is not healthy while no club has reported from the new process", () => {
    expect(restartHealthDecision({ expected: 3, reported: 0 })).toEqual({ healthy: false, verified: true, expected: 3, reported: 0 });
  });

  it("cannot verify with no monitored clubs, and does not roll back for that", () => {
    expect(restartHealthDecision({ expected: 0, reported: 0 })).toEqual({ healthy: true, verified: false, expected: 0, reported: 0 });
  });
});
