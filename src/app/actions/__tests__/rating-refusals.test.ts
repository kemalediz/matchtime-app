/**
 * THE RATE PAGE'S REFUSALS ARE RETURNED, NOT THROWN (2026-12-04).
 *
 * Next hides a thrown server action message in a production build, so a
 * player who opened an old rating link saw "An error occurred in the
 * Server Components render" instead of "Rating window has closed". The
 * refusals a player can meet are now `{ ok: false, error }`; not being
 * signed in is still thrown.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const H = 60 * 60 * 1000;
const s = vi.hoisted(() => ({
  user: { id: "u-rater" } as { id: string } | null,
  match: null as null | Record<string, unknown>,
  attendance: { status: "CONFIRMED" } as { status: string } | null,
}));
const upsert = vi.fn();

vi.mock("@/lib/auth", () => ({ auth: async () => (s.user ? { user: s.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    match: { findUnique: async () => s.match },
    attendance: {
      findUnique: async () => s.attendance,
      findMany: async () => [{ userId: "u-a" }, { userId: "u-rater" }],
    },
    rating: { upsert: (...a: unknown[]) => upsert(...a), findMany: async () => [] },
    userMerge: { findFirst: async () => null },
  },
}));

import { submitRatings } from "../ratings";

const RATINGS = { ratings: [{ playerId: "u-a", score: 7 }] };

function match(over: Record<string, unknown> = {}) {
  return { id: "m-1", status: "COMPLETED", date: new Date(Date.now() - 2 * H), activity: { ratingWindowHours: 72 }, ...over };
}

beforeEach(() => {
  upsert.mockReset();
  upsert.mockResolvedValue({});
  s.user = { id: "u-rater" };
  s.match = match();
  s.attendance = { status: "CONFIRMED" };
});

describe("submitRatings", () => {
  it("saves and returns { ok: true, saved, skipped }", async () => {
    await expect(submitRatings("m-1", RATINGS)).resolves.toEqual({ ok: true, saved: 1, skipped: 0 });
  });

  it("after the window: returned refusal, nothing written", async () => {
    s.match = match({ date: new Date(Date.now() - 73 * H) });
    await expect(submitRatings("m-1", RATINGS)).resolves.toEqual({ ok: false, error: "Rating window has closed" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("before the game is completed: returned refusal", async () => {
    s.match = match({ status: "UPCOMING" });
    await expect(submitRatings("m-1", RATINGS)).resolves.toEqual({ ok: false, error: "Match not completed yet" });
  });

  it("not in the squad: returned refusal", async () => {
    s.attendance = { status: "DROPPED" };
    await expect(submitRatings("m-1", RATINGS)).resolves.toEqual({ ok: false, error: "Only match participants can rate" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("still throws when not signed in", async () => {
    s.user = null;
    await expect(submitRatings("m-1", RATINGS)).rejects.toThrow(/Not authenticated/);
  });
});
