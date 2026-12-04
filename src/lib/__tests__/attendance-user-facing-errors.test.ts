/**
 * The attendance writer's refusals a PLAYER can meet on the web are
 * `UserFacingError`s (2026-12-04), so the "I'm in" / "Drop out" server
 * actions return their sentence instead of throwing it: Next hides a
 * thrown server action message in a production build.
 *
 *   - registerAttendance: "Previous match (...) hasn't been completed yet"
 *   - cancelAttendance:   "Not attending this match", and the lost race
 *     "The squad changed while this drop was being written"
 *
 * "Match not found" stays a plain Error: no page offers a button for a
 * match that does not exist.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UserFacingError } from "../action-result";

const h = vi.hoisted(() => ({
  row: { id: "a1", status: "CONFIRMED", position: 3 } as { id: string; status: string; position: number } | null,
  updateCount: 1,
  inFlight: null as { id: string; date: Date } | null,
  match: true,
}));

vi.mock("../db", () => {
  const db: Record<string, unknown> = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(db);
    },
  };
  return {
    db: Object.assign(db, {
      match: {
        findUnique: async () =>
          h.match
            ? {
                id: "m1",
                maxPlayers: 14,
                date: new Date(Date.now() + 3 * 86400_000),
                attendanceDeadline: new Date(Date.now() + 2 * 86400_000),
                activity: { orgId: "mt", name: "Wednesday 7-a-side", org: { benchPickMode: "first-come", squadMode: "weekly" } },
              }
            : null,
        findFirst: async () => h.inFlight,
      },
      attendance: {
        findUnique: async () => h.row,
        update: async () => ({}),
        updateMany: async () => ({ count: h.updateCount }),
        count: async () => 0,
      },
      attendanceEvent: { create: async () => ({}) },
      sentNotification: { deleteMany: async () => ({ count: 0 }) },
    }),
  };
});
vi.mock("../bot-scheduler", () => ({ requestBenchConfirmationOnDrop: vi.fn(async () => {}), queueSlotEmojiRefresh: vi.fn(async () => {}) }));
vi.mock("../squad-announce", () => ({ announceSquadFullIfJustFilled: vi.fn(async () => {}) }));
vi.mock("../admin-channel", () => ({ sendAdminNotice: vi.fn(async () => ({ channel: "dm", queued: 1 })) }));
vi.mock("../partner-guest", () => ({ tellGuestTakenOffByAdmin: vi.fn(async () => false) }));

import { cancelAttendance, registerAttendance } from "../attendance";

const OWN_OUT = { cause: "self-attendance", actorKind: "player", actorUserId: "u1", sourceRef: "web:dropFromMatch" } as const;
const OWN_IN = { cause: "self-attendance", actorKind: "player", actorUserId: "u1", sourceRef: "web:attendMatch" } as const;

beforeEach(() => {
  h.row = { id: "a1", status: "CONFIRMED", position: 3 };
  h.updateCount = 1;
  h.inFlight = null;
  h.match = true;
});

describe("cancelAttendance refusals", () => {
  it("not in the squad: a UserFacingError", async () => {
    h.row = null;
    const err = await cancelAttendance("u1", "m1", OWN_OUT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as Error).message).toBe("Not attending this match");
  });

  it("the squad changed under the drop: a UserFacingError", async () => {
    h.updateCount = 0;
    const err = await cancelAttendance("u1", "m1", OWN_OUT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as Error).message).toMatch(/squad changed/);
  });

  it("a missing match stays a plain Error", async () => {
    h.match = false;
    const err = await cancelAttendance("u1", "m1", OWN_OUT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(UserFacingError);
  });
});

describe("registerAttendance refusals", () => {
  it("an earlier game still in flight: a UserFacingError naming its date", async () => {
    h.inFlight = { id: "m0", date: new Date("2026-12-01T19:00:00Z") };
    const err = await registerAttendance("u1", "m1", { event: OWN_IN }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as Error).message).toMatch(/Previous match \(2026-12-01\) hasn't been completed yet/);
  });
});
