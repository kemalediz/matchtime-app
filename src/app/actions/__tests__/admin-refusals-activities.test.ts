/**
 * ADMIN ACTIVITIES PAGE: A REFUSAL IS RETURNED, NOT THROWN (2026-12-04).
 *
 * In a production build Next replaces the message of an error thrown by a
 * server action with "An error occurred in the Server Components render",
 * so the activities page showed organisers that line instead of the
 * reason (lib/action-result.ts). A refusal the organiser can meet (a box
 * filled in wrong, a range the game cannot take, next week's game already
 * made) now comes back as `{ ok: false, error }` and nothing is written.
 * Not signed in, not an admin, a missing activity: still thrown.
 *
 * auth / db / org / next-cache are mocked: no live DB, no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());
const requireOrgAdmin = vi.hoisted(() => vi.fn());
const savePlayerRange = vi.hoisted(() => vi.fn());
const saveOpenSquadMinimum = vi.hoisted(() => vi.fn());
const m = vi.hoisted(() => ({
  activity: null as Record<string, unknown> | null,
  activityCreate: vi.fn(),
  matchFindFirst: vi.fn(),
  matchCreate: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/org", () => ({ requireOrgAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/player-range-save", () => ({ savePlayerRange }));
vi.mock("@/lib/open-squad-save", () => ({ saveOpenSquadMinimum }));
vi.mock("@/lib/venue-location-schedule", () => ({ scheduleVenueResolve: vi.fn(), scheduleVenuePickResolve: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    activity: {
      findUnique: vi.fn(async () => (m.activity ? { ...m.activity } : null)),
      create: m.activityCreate,
    },
    sport: { findFirst: vi.fn(async () => ({ id: "s-7", orgId: "org-a", preset: "football-7aside", name: "Football 7-a-side" })) },
    match: { findFirst: m.matchFindFirst, create: m.matchCreate },
  },
}));

import { createActivity, generateMatchesForActivity, setActivityPlayerRange } from "../activities";

const GOOD = { orgId: "org-a", sportId: "s-7", name: "Tuesday 7s", dayOfWeek: 2, time: "20:00", venue: "Goals Sutton", deadlineHours: 5, matchDurationMins: 60 };

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { id: "u-admin" } });
  requireOrgAdmin.mockResolvedValue(undefined);
  m.activityCreate.mockResolvedValue({ id: "act-new" });
  m.matchFindFirst.mockResolvedValue(null);
  m.activity = {
    id: "act-1",
    orgId: "org-a",
    dayOfWeek: 2,
    time: "20:00",
    deadlineHours: 5,
    minPlayers: null,
    maxPlayers: null,
    sport: { playersPerTeam: 7 },
    org: { language: "en", openSquad: false },
  };
});

describe("createActivity", () => {
  it("returns { ok: true } when the game is created", async () => {
    await expect(createActivity(GOOD)).resolves.toEqual({ ok: true });
    expect(m.activityCreate).toHaveBeenCalledOnce();
  });

  it.each([
    [{ name: "X" }, "Name must be at least 2 characters"],
    [{ venue: "G" }, "Venue must be at least 2 characters"],
    [{ time: "25:00" }, "Time must be HH:mm format"],
    [{ deadlineHours: Number.NaN }, "Deadline must be 1 to 48 hours before"],
    [{ matchDurationMins: 5 }, "Match duration must be 20 to 180 minutes"],
  ])("a box filled in wrong (%j) comes back as a refusal and nothing is created", async (patch, error) => {
    await expect(createActivity({ ...GOOD, ...patch })).resolves.toEqual({ ok: false, error });
    expect(m.activityCreate).not.toHaveBeenCalled();
  });

  it("not signed in is still thrown", async () => {
    auth.mockResolvedValue(null);
    await expect(createActivity(GOOD)).rejects.toThrow("Not authenticated");
  });
});

describe("generateMatchesForActivity", () => {
  it("returns { ok: true } when next week's game is made", async () => {
    await expect(generateMatchesForActivity("act-1")).resolves.toEqual({ ok: true });
    expect(m.matchCreate).toHaveBeenCalledOnce();
  });

  it("a game already there that day is a refusal, and nothing is created", async () => {
    m.matchFindFirst.mockResolvedValue({ id: "m-existing" });
    await expect(generateMatchesForActivity("act-1")).resolves.toEqual({ ok: false, error: "Match already exists for this date" });
    expect(m.matchCreate).not.toHaveBeenCalled();
  });

  it("a missing activity is still thrown", async () => {
    m.activity = null;
    await expect(generateMatchesForActivity("nope")).rejects.toThrow("Activity not found");
  });
});

describe("setActivityPlayerRange", () => {
  it("a saved range comes back with ok: true and the stored numbers", async () => {
    savePlayerRange.mockResolvedValue({ ok: true, minPlayers: 12, maxPlayers: 16 });
    await expect(setActivityPlayerRange("act-1", { min: 12, max: 16 })).resolves.toEqual({ ok: true, minPlayers: 12, maxPlayers: 16 });
  });

  it("a range the game cannot take is a refusal in words", async () => {
    savePlayerRange.mockResolvedValue({ ok: false, error: "min-above-places", field: "min", places: 14, ceiling: 30, activityName: "Tuesday 7s" });
    const res = await setActivityPlayerRange("act-1", { min: 20 });
    expect(res.ok).toBe(false);
    expect((res as { error: string }).error).toMatch(/Tuesday 7s/);
  });

  it("a game switched to another size this week is a refusal", async () => {
    savePlayerRange.mockResolvedValue({
      ok: false,
      error: "switched-match",
      field: "min",
      places: 14,
      ceiling: 30,
      activityName: "Tuesday 7s",
      matchDate: new Date("2026-12-08T20:00:00Z"),
      perSide: 6,
      backTo: 7,
    });
    const res = await setActivityPlayerRange("act-1", { min: 10 });
    expect(res.ok).toBe(false);
    expect((res as { error: string }).error).toMatch(/Switch it back first/);
  });

  it("an open squad's minimum refused by the save core is a refusal carrying its sentence", async () => {
    m.activity = { ...m.activity!, org: { language: "en", openSquad: true } };
    saveOpenSquadMinimum.mockResolvedValue({ outcome: "player-range-refused", replyText: "The minimum must be a whole number from 2." });
    await expect(setActivityPlayerRange("act-1", { min: 1 })).resolves.toEqual({
      ok: false,
      error: "The minimum must be a whole number from 2.",
    });
  });

  it("not an admin is still thrown", async () => {
    requireOrgAdmin.mockRejectedValue(new Error("Admin access required"));
    await expect(setActivityPlayerRange("act-1", { min: 12 })).rejects.toThrow("Admin access required");
    expect(savePlayerRange).not.toHaveBeenCalled();
  });
});
