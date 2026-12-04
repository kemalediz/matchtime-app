/**
 * THE ADMIN MATCH-DAY REFUSALS ARE RETURNED, NOT THROWN (2026-12-04).
 *
 * In a production build Next replaces the message of an error thrown by a
 * server action with "An error occurred in the Server Components render".
 * The admin match pages (cancel, "this game didn't happen", switch format,
 * teams, score) toasted `err.message`, so an organiser refused for a
 * reason he can act on ("This match is already completed", "Players are
 * on the same team") saw that generic line instead.
 *
 * Every refusal meant for the organiser now comes back as
 * `{ ok: false, error }`, and nothing is written before it. Not being
 * signed in, not being an admin, a missing match and any internal failure
 * are still thrown: the page shows its own fallback for those
 * (lib/action-result.ts).
 *
 * auth / db / org / next-cache and the cores are mocked: no live DB.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UserFacingError } from "@/lib/action-result";
import { t } from "@/lib/i18n/t";
import { PAST_CANCEL_WINDOW_DAYS } from "@/lib/match-cancel-rules";

const authMock = vi.fn();
const requireOrgAdmin = vi.fn();
const matchFindUnique = vi.fn();
const matchUpdate = vi.fn();
const teamFindUnique = vi.fn();
const teamUpdate = vi.fn();
const cancelMatchById = vi.fn();
const restoreMatchById = vi.fn();
const resizeMatch = vi.fn();
const switchMatchToActivity = vi.fn();
const revalidatePath = vi.fn();

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));
vi.mock("@/lib/org", () => ({ requireOrgAdmin: (...a: unknown[]) => requireOrgAdmin(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/email", () => ({ sendRatingEmails: vi.fn() }));
vi.mock("@/lib/rolling-squad", () => ({ findCarryOverSource: vi.fn(), seedRollingSquad: vi.fn() }));
vi.mock("@/lib/attendance-events", () => ({ recordAttendanceEvent: vi.fn() }));
vi.mock("@/lib/team-generation", () => ({ generateTeamsForMatch: vi.fn() }));
vi.mock("@/lib/match-cancel", () => ({
  cancelMatchById: (...a: unknown[]) => cancelMatchById(...a),
  restoreMatchById: (...a: unknown[]) => restoreMatchById(...a),
  notPlayedGameLabel: (_lang: string, name: string) => name,
  notPlayedReply: () => "marked as not played",
}));
vi.mock("@/lib/format-resize", () => ({
  resizeMatch: (...a: unknown[]) => resizeMatch(...a),
  previewResize: vi.fn(),
}));
const elo = vi.hoisted(() => ({ setMatchScore: vi.fn(), reconcileMatchElo: vi.fn() }));
vi.mock("@/lib/match-elo", async (orig) => ({ ...(await orig<typeof import("@/lib/match-elo")>()), ...elo }));
vi.mock("@/lib/activity-format-switch", () => ({
  switchMatchToActivity: (...a: unknown[]) => switchMatchToActivity(...a),
}));
vi.mock("@/lib/db", () => ({
  db: {
    match: {
      findUnique: (...a: unknown[]) => matchFindUnique(...a),
      update: (...a: unknown[]) => matchUpdate(...a),
    },
    teamAssignment: {
      findUnique: (...a: unknown[]) => teamFindUnique(...a),
      update: (...a: unknown[]) => teamUpdate(...a),
    },
  },
}));

import { cancelMatch, resizeMatchFormat, restorePlayedMatch, switchMatchFormat, updateMatchScore } from "../matches";
import { movePlayerToOtherTeam, swapPlayers } from "../teams";

const en = t("en");
const PAST = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
const FUTURE = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
const matchRow = (date = PAST) => ({
  id: "m1",
  date,
  status: "UPCOMING",
  activity: { orgId: "org1", org: { language: "en" } },
});

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue({ user: { id: "admin" } });
  requireOrgAdmin.mockResolvedValue(undefined);
  matchFindUnique.mockResolvedValue(matchRow());
});

describe("cancelMatch", () => {
  it("a match already completed: returned, in the club's language", async () => {
    cancelMatchById.mockResolvedValue({ kind: "completed" });
    await expect(cancelMatch("m1")).resolves.toEqual({ ok: false, error: en.not_played_already_completed });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("a game older than the window: returned", async () => {
    cancelMatchById.mockResolvedValue({ kind: "too-old" });
    await expect(cancelMatch("m1")).resolves.toEqual({
      ok: false,
      error: en.not_played_too_old({ days: PAST_CANCEL_WINDOW_DAYS }),
    });
  });

  it("a game with a score: returned", async () => {
    cancelMatchById.mockResolvedValue({ kind: "scored", activityName: "Tuesday 5s", date: PAST });
    await expect(cancelMatch("m1")).resolves.toEqual({
      ok: false,
      error: en.not_played_scored({ game: "Tuesday 5s" }),
    });
  });

  it("a cancel that went through still returns its message", async () => {
    cancelMatchById.mockResolvedValue({ kind: "cancelled" });
    await expect(cancelMatch("m1")).resolves.toEqual({ message: null });
  });

  it("not signed in, not an admin, a missing match: still thrown", async () => {
    authMock.mockResolvedValueOnce(null);
    await expect(cancelMatch("m1")).rejects.toThrow("Not authenticated");
    requireOrgAdmin.mockRejectedValueOnce(new Error("Admin access required"));
    await expect(cancelMatch("m1")).rejects.toThrow("Admin access required");
    matchFindUnique.mockResolvedValueOnce(null);
    await expect(cancelMatch("m1")).rejects.toThrow("Match not found");
    expect(cancelMatchById).not.toHaveBeenCalled();
  });
});

describe("restorePlayedMatch", () => {
  it("a game still to come: returned, and the core is never called", async () => {
    matchFindUnique.mockResolvedValue(matchRow(FUTURE));
    await expect(restorePlayedMatch("m1")).resolves.toEqual({
      ok: false,
      error: en.not_played_restore_none({ days: PAST_CANCEL_WINDOW_DAYS }),
    });
    expect(restoreMatchById).not.toHaveBeenCalled();
  });

  it("nothing to put back: returned", async () => {
    restoreMatchById.mockResolvedValue({ kind: "none" });
    await expect(restorePlayedMatch("m1")).resolves.toEqual({
      ok: false,
      error: en.not_played_restore_none({ days: PAST_CANCEL_WINDOW_DAYS }),
    });
  });

  it("past the window: returned", async () => {
    restoreMatchById.mockResolvedValue({ kind: "past" });
    await expect(restorePlayedMatch("m1")).resolves.toEqual({
      ok: false,
      error: en.not_played_too_old({ days: PAST_CANCEL_WINDOW_DAYS }),
    });
  });
});

describe("resizeMatchFormat", () => {
  it("a size the core refuses: its reply is returned, nothing revalidated", async () => {
    resizeMatch.mockResolvedValue({ outcome: "format-too-late", replyText: "Too late to change it now.", promoted: [], demoted: [] });
    await expect(resizeMatchFormat("m1", 6)).resolves.toEqual({ ok: false, error: "Too late to change it now." });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("a switch that went through returns its outcome", async () => {
    resizeMatch.mockResolvedValue({ outcome: "format-switched", replyText: "Now 6 a side.", promoted: [], demoted: [] });
    await expect(resizeMatchFormat("m1", 6)).resolves.toEqual({ outcome: "format-switched", message: "Now 6 a side." });
  });
});

describe("switchMatchFormat", () => {
  it("the core's refusal for the organiser is returned", async () => {
    switchMatchToActivity.mockRejectedValue(new UserFacingError("Can't switch from Football to Basketball: they are different sports"));
    await expect(switchMatchFormat("m1", "act-b")).resolves.toEqual({
      ok: false,
      error: "Can't switch from Football to Basketball: they are different sports",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("any other failure is still thrown", async () => {
    switchMatchToActivity.mockRejectedValue(new Error("Target activity not found or not in your org"));
    await expect(switchMatchFormat("m1", "act-b")).rejects.toThrow("Target activity not found");
  });
});

describe("updateMatchScore", () => {
  it("a score that isn't a number (the teams page's empty box): returned, nothing written", async () => {
    matchFindUnique.mockResolvedValue({
      id: "m1",
      status: "COMPLETED",
      date: new Date(Date.now() - 5 * 3600_000),
      activity: { orgId: "org1", matchDurationMins: 60, org: { language: "en" } },
    });
    await expect(updateMatchScore("m1", { redScore: Number.NaN, yellowScore: 3 })).resolves.toEqual({
      ok: false,
      error: en.score_panel_err_invalid,
    });
    expect(elo.setMatchScore).not.toHaveBeenCalled();
  });
});

describe("swapPlayers", () => {
  it("a player not on a team: returned, nothing written", async () => {
    teamFindUnique.mockResolvedValueOnce({ id: "a1", team: "RED" }).mockResolvedValueOnce(null);
    await expect(swapPlayers("m1", "u1", "u2")).resolves.toEqual({ ok: false, error: "Players not assigned to teams" });
    expect(teamUpdate).not.toHaveBeenCalled();
  });

  it("both on the same team: returned, nothing written", async () => {
    teamFindUnique.mockResolvedValueOnce({ id: "a1", team: "RED" }).mockResolvedValueOnce({ id: "a2", team: "RED" });
    await expect(swapPlayers("m1", "u1", "u2")).resolves.toEqual({ ok: false, error: "Players are on the same team" });
    expect(teamUpdate).not.toHaveBeenCalled();
  });
});

describe("movePlayerToOtherTeam", () => {
  it("a player not on a team: returned, nothing written", async () => {
    teamFindUnique.mockResolvedValueOnce(null);
    await expect(movePlayerToOtherTeam("m1", "u1")).resolves.toEqual({ ok: false, error: "Player isn't assigned to a team" });
    expect(teamUpdate).not.toHaveBeenCalled();
  });
});
