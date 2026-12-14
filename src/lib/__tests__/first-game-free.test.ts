/**
 * A NEWCOMER'S FIRST GAME IS FREE, AUTOMATICALLY (Kemal, 8 Dec 2026 23:21:
 * "the system should recognise the 1st match of local players and never
 * send any payment link to them, i don't need to mark them as free").
 *
 * Scope: only a club that promises it. Today that is Sutton FC alone (the
 * /play line, the link card and the game picture say "First game free" only
 * for Sutton, `pool/campaign-game-line.ts`), so the gate is that same list.
 *
 * First game: the player has no CONFIRMED attendance at an EARLIER,
 * non-cancelled match of the same club. A partner club's guest on this
 * match is not a local newcomer and pays (Kemal, 8 Dec 2026).
 *
 * At release the newcomer gets no pay link and the free place is stamped
 * with reason `first-game-free` (no "free place" DM either). At send time
 * a queued link to a first game is dropped, so a race cannot slip one out.
 * db is mocked; nothing is sent; no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const SUTTON = "cmnnwhdx30000zfr85q18lyy9";

const h = vi.hoisted(() => ({
  matchRow: null as Record<string, unknown> | null,
  botJobs: [] as Array<{ phone: string; text: string; aboutKey?: string }>,
  waivers: [] as Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>,
  priorPlayed: [] as Array<{ userId: string; matchId?: string }>,
  partnerPlaces: [] as Array<{ userId: string }>,
  unplayed: [] as Array<{ userId: string; matchId: string }>,
  unplayedQuery: null as unknown,
  priorQuery: null as unknown,
}));

vi.mock("../db", () => ({
  db: {
    match: { findUnique: async () => h.matchRow, update: async () => ({}) },
    user: { findUnique: async () => null },
    attendance: {
      findMany: async (q: unknown) => {
        h.priorQuery = q;
        return h.priorPlayed;
      },
      updateMany: async (q: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        h.waivers.push(q);
        return { count: 1 };
      },
      findUnique: async () => null,
    },
    guestPlace: {
      // The partner guests on this match name `source`; the unplayed guest games `result`.
      findMany: async (q: { where: Record<string, unknown> }) => {
        if (!("result" in q.where)) return h.partnerPlaces;
        h.unplayedQuery = q;
        return h.unplayed;
      },
    },
    botJob: {
      create: async ({ data }: { data: { phone: string; text: string; aboutKey?: string } }) => {
        h.botJobs.push(data);
        return data;
      },
    },
  },
}));
vi.mock("../short-link", () => ({ buildShortMagicLinkUrl: async () => "https://mt.test/l/pay" }));
vi.mock("../magic-link", () => ({ signMagicLinkToken: () => "token", MAGIC_LINK_TTL: { bookmark: 1, actionNudge: 1 } }));

import { releaseMatchPayments } from "../payment-flow";
import { clubGivesFirstGameFree, FIRST_GAME_FREE_ORG_IDS } from "../first-game-free-rules";
import { FEE_WAIVER_REASON_FIRST_GAME } from "../fee-waiver-rules";
import { campaignGameClub } from "../pool/campaign-game-line";
import { payLinkNotOwedReason } from "../pay-link-job-rules";

const DATE = new Date("2026-12-08T21:30:00Z");

function squad(orgId: string) {
  const row = (id: string, name: string, phone: string) => ({
    userId: id,
    status: "CONFIRMED",
    paymentMethod: null,
    paidAt: null,
    feeWaivedAt: null,
    user: { id, name, phoneNumber: phone },
  });
  return {
    id: "m1",
    date: DATE,
    feePerPlayer: 10,
    paymentLinksReleasedAt: DATE,
    activity: {
      name: "Tuesday 7-a-side",
      orgId,
      org: {
        paymentHolderId: "col",
        language: "en",
        paymentCollectionEnabled: true,
        payMethodPayByBank: false,
        payMethodCard: false,
        payMethodDirect: true,
        stripeChargesEnabled: false,
      },
    },
    attendances: [row("reg", "Regular", "+447700900001"), row("new", "Newcomer", "+447700900002"), row("vet", "Partner Guest", "+447700900003")],
  };
}

beforeEach(() => {
  h.botJobs.length = 0;
  h.waivers.length = 0;
  h.priorQuery = null;
  // The regular has played here before; the newcomer and the guest have not.
  h.priorPlayed = [{ userId: "reg", matchId: "m0" }];
  h.partnerPlaces = [{ userId: "vet" }];
  h.unplayed = [];
});

describe("which clubs give a newcomer's first game free", () => {
  it("Sutton FC, and no other club", () => {
    expect(clubGivesFirstGameFree(SUTTON)).toBe(true);
    expect(clubGivesFirstGameFree("fnf")).toBe(false);
    expect(clubGivesFirstGameFree(null)).toBe(false);
    expect([...FIRST_GAME_FREE_ORG_IDS]).toEqual([SUTTON]);
  });

  it("is the same list the public offer reads: every campaign club that says 'first game free' gives it, and only those", () => {
    for (const code of ["fb", "fb1", "fb2", "nd", "sng", "sc"]) {
      const club = campaignGameClub(code)!;
      expect(club.firstGameFree).toBe(clubGivesFirstGameFree(club.orgId));
    }
  });
});

describe("releaseMatchPayments at a club that gives the first game free", () => {
  it("the newcomer gets no pay link and is stamped free with reason first-game-free; the regular and the partner guest get links", async () => {
    h.matchRow = squad(SUTTON);
    expect(await releaseMatchPayments("m1", { now: DATE })).toBe(2);
    expect(h.botJobs.map((j) => j.phone).sort()).toEqual(["447700900001", "447700900003"]);
    expect(h.waivers).toHaveLength(1);
    expect(h.waivers[0].where).toMatchObject({ matchId: "m1", userId: "new", paidAt: null, feeWaivedAt: null });
    expect(h.waivers[0].data).toMatchObject({ feeWaivedReason: FEE_WAIVER_REASON_FIRST_GAME, feeWaivedByUserId: null });
    expect(FEE_WAIVER_REASON_FIRST_GAME).toBe("first-game-free");
  });

  it("no DM of any kind goes to the newcomer (not even the free place notice)", async () => {
    h.matchRow = squad(SUTTON);
    await releaseMatchPayments("m1", { now: DATE });
    expect(h.botJobs.some((j) => j.phone === "447700900002")).toBe(false);
  });

  it("'played before' means a CONFIRMED place at an earlier, non-cancelled match of the same club", async () => {
    h.matchRow = squad(SUTTON);
    await releaseMatchPayments("m1", { now: DATE });
    expect(h.priorQuery).toMatchObject({
      where: {
        status: "CONFIRMED",
        matchId: { not: "m1" },
        match: { activity: { orgId: SUTTON }, date: { lt: DATE }, status: { not: "CANCELLED" } },
      },
    });
  });

  it("the check failing costs nobody a link: everyone is sent one, and the send-time check looks again", async () => {
    h.matchRow = squad(SUTTON);
    h.priorPlayed = null as unknown as Array<{ userId: string }>; // makes the loader throw
    expect(await releaseMatchPayments("m1", { now: DATE })).toBe(3);
    expect(h.waivers).toHaveLength(0);
  });
});

describe("an earlier game he never played does not count as played", () => {
  it("his guest record at the earlier match says no-show, late-cancel or withdrawn: this is still his first game", async () => {
    h.matchRow = squad(SUTTON);
    h.priorPlayed = [{ userId: "reg", matchId: "m0" }, { userId: "new", matchId: "m-1" }];
    h.unplayed = [{ userId: "new", matchId: "m-1" }];
    expect(await releaseMatchPayments("m1", { now: DATE })).toBe(2);
    expect(h.waivers.map((w) => w.where.userId)).toEqual(["new"]);
    expect(h.unplayedQuery).toMatchObject({
      where: { orgId: SUTTON, result: { in: ["no-show", "late-cancel", "withdrawn"] } },
    });
  });

  it("a played guest game (or one at a different match) still counts", async () => {
    h.matchRow = squad(SUTTON);
    h.priorPlayed = [{ userId: "reg", matchId: "m0" }, { userId: "new", matchId: "m-1" }];
    h.unplayed = [{ userId: "new", matchId: "m-2" }];
    expect(await releaseMatchPayments("m1", { now: DATE })).toBe(3);
    expect(h.waivers).toHaveLength(0);
  });
});

describe("releaseMatchPayments at any other club", () => {
  it("a newcomer pays as everyone does, and nothing extra is read", async () => {
    h.matchRow = squad("fnf");
    expect(await releaseMatchPayments("m1", { now: DATE })).toBe(3);
    expect(h.waivers).toHaveLength(0);
    expect(h.priorQuery).toBeNull();
  });
});

describe("the send-time check treats a first game as not owed", () => {
  it("first-game-free: the queued link is dropped", () => {
    const attendance = { status: "CONFIRMED", paidAt: null, feeWaivedAt: null, directPendingAt: null, paymentMethod: null };
    const match = { status: "COMPLETED", feePerPlayer: 10, paymentLinksReleasedAt: DATE, collectorId: "col", collectionEnabled: true };
    expect(payLinkNotOwedReason({ userId: "new", attendance, match, firstGameFree: true })).toBe("first-game-free");
    expect(payLinkNotOwedReason({ userId: "new", attendance, match, firstGameFree: false })).toBeNull();
    expect(payLinkNotOwedReason({ userId: "new", attendance, match })).toBeNull();
    // Paid still wins.
    expect(payLinkNotOwedReason({ userId: "new", attendance: { ...attendance, paidAt: DATE }, match, firstGameFree: true })).toBe("paid");
  });
});

describe("/collect names the reason", () => {
  it("a first game free place reads 'Free place, first game' (EN) and 'Ücretsiz yer, ilk maç' (TR); an organiser's reads as before", async () => {
    const { isFirstGameFreePlace } = await import("../fee-waiver-rules");
    const { t } = await import("../i18n/t");
    const at = new Date();
    expect(isFirstGameFreePlace({ feeWaivedAt: at, feeWaivedReason: "first-game-free" })).toBe(true);
    expect(isFirstGameFreePlace({ feeWaivedAt: at, feeWaivedReason: "organiser" })).toBe(false);
    expect(isFirstGameFreePlace({ feeWaivedAt: null, feeWaivedReason: "first-game-free" })).toBe(false);
    expect(t("en").collect_free_first_game).toBe("Free place, first game");
    expect(t("tr").collect_free_first_game).toBe("Ücretsiz yer, ilk maç");
  });
});

describe("the collector's ack names the free first games", () => {
  const deps = (lang: "en" | "tr", release: () => Promise<unknown>) => ({
    now: () => DATE,
    pendingMatch: async () => ({ id: "m1", name: "Tuesday 7-a-side", feePendingConfirm: 10, lang, payMethods: ["direct" as const] }),
    headcount: async () => 2,
    judge: async () => ({ intent: "yes" as const, amount: null, amountIs: null, confidence: 0.95, reasoning: "stub" }),
    release: release as never,
    cancel: async () => {},
    stage: async () => {},
  });

  it("one line after the ack: 'Free first game: Liam' (EN) and 'İlk maçı ücretsiz: Liam' (TR)", async () => {
    const { runCollectorFeeReply } = await import("../payment-flow");
    const en = await runCollectorFeeReply("✅", deps("en", async () => ({ queued: 2, firstGameNames: ["Liam"] })));
    expect(en?.released).toBe(2);
    expect(en?.reply).toMatch(/^✅ Done, sent 2 pay links [\s\S]*\nFree first game: Liam$/);
    const tr = await runCollectorFeeReply("✅", deps("tr", async () => ({ queued: 2, firstGameNames: ["Liam", "Sam"] })));
    expect(tr?.reply).toMatch(/gönderdim\. [\s\S]*\nİlk maçı ücretsiz: Liam ve Sam$/);
  });

  it("no first game: the ack as before, no extra line (and a plain number from release still works)", async () => {
    const { runCollectorFeeReply } = await import("../payment-flow");
    const r = await runCollectorFeeReply("✅", deps("en", async () => 2));
    expect(r?.reply).not.toContain("first game");
    expect(r?.reply).not.toContain("\n");
  });

  it("the release reports the names it made free", async () => {
    const { releaseMatchPaymentsDetailed } = await import("../payment-flow");
    h.matchRow = squad(SUTTON);
    expect(await releaseMatchPaymentsDetailed("m1", { now: DATE })).toEqual({ queued: 2, firstGameNames: ["Newcomer"] });
  });
});
