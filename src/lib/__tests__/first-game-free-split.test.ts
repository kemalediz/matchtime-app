/**
 * A first game made free must not count in the fee split (Kemal, 8 Dec
 * 2026). The free stamp is written at release, after the collector has
 * given the amount, so the counts the fee question and a "£X total to
 * split" read work the first-game set out themselves: at Sutton FC a
 * newcomer on his first game is neither in the headcount nor charged, and
 * the confirm says he was left out. Any other club: counts as before.
 * db is mocked; nothing is sent; no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const SUTTON = "cmnnwhdx30000zfr85q18lyy9";
const DATE = new Date("2026-12-08T21:30:00Z");

const h = vi.hoisted(() => ({
  orgId: "",
  counts: { headcount: 12, free: 0 },
  rows: [] as Array<Record<string, unknown>>,
  priorPlayed: [] as Array<{ userId: string }>,
  attendanceFindMany: [] as unknown[],
}));

vi.mock("../db", () => ({
  db: {
    match: { findUnique: async () => ({ date: DATE, activity: { orgId: h.orgId } }) },
    attendance: {
      // The headcount query names `AND`; the free-place query `feeWaivedAt`.
      count: async (q: { where: Record<string, unknown> }) => ("AND" in q.where ? h.counts.headcount : h.counts.free),
      findMany: async (q: { where: Record<string, unknown> }) => {
        h.attendanceFindMany.push(q);
        // The squad read names the match; the played-before read names `match`.
        return "match" in q.where ? h.priorPlayed : h.rows;
      },
    },
    guestPlace: { findMany: async () => [] },
  },
}));

import { collectorFeeCounts } from "../payment-flow";
import { firstGameFreeAmong } from "../first-game-free";

const row = (userId: string, over: Record<string, unknown> = {}) => ({
  userId,
  status: "CONFIRMED",
  paidAt: null,
  feeWaivedAt: null,
  paymentMethod: null,
  ...over,
});

beforeEach(() => {
  h.attendanceFindMany.length = 0;
  h.counts = { headcount: 12, free: 0 };
  // 13 confirmed: the collector, 10 regulars who played before, 2 newcomers.
  h.rows = [row("col"), ...Array.from({ length: 10 }, (_, i) => row(`reg${i}`)), row("new1"), row("new2")];
  h.priorPlayed = Array.from({ length: 10 }, (_, i) => ({ userId: `reg${i}` }));
});

describe("collectorFeeCounts: the numbers a total is split by", () => {
  it("Sutton FC: two newcomers on their first game come out of the headcount and into the free count", async () => {
    h.orgId = SUTTON;
    expect(await collectorFeeCounts("m1", "col")).toEqual({ headcount: 10, freeCount: 2 });
  });

  it("so £100 total splits £10 each over the 10 who pay, not £8.33 over 12", async () => {
    h.orgId = SUTTON;
    const { headcount } = await collectorFeeCounts("m1", "col");
    expect(Math.round((100 / headcount) * 100) / 100).toBe(10);
  });

  it("an existing free place still counts as free, and adds to the first games", async () => {
    h.orgId = SUTTON;
    h.counts = { headcount: 11, free: 1 };
    h.rows = [...h.rows.filter((r) => r.userId !== "reg0"), row("reg0", { feeWaivedAt: DATE })];
    expect(await collectorFeeCounts("m1", "col")).toEqual({ headcount: 9, freeCount: 3 });
  });

  it("any other club: the counts are exactly as before, and no squad is read", async () => {
    h.orgId = "fnf";
    expect(await collectorFeeCounts("m1", "col")).toEqual({ headcount: 12, freeCount: 0 });
    expect(h.attendanceFindMany).toHaveLength(0);
  });
});

describe("firstGameFreeAmong: only players who would owe are candidates", () => {
  it("never the collector, a monthly regular, a paid or already free player, or someone not confirmed", async () => {
    h.priorPlayed = [];
    const set = await firstGameFreeAmong({
      orgId: SUTTON,
      matchId: "m1",
      matchDate: DATE,
      collectorId: "col",
      rows: [
        row("col"),
        row("monthly", { paymentMethod: "monthly" }),
        row("paid", { paidAt: DATE }),
        row("free", { feeWaivedAt: DATE }),
        row("bench", { status: "BENCH" }),
        row("new"),
      ],
    });
    expect([...set]).toEqual(["new"]);
  });
});
