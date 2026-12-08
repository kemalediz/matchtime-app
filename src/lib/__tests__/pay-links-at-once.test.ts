/**
 * The weekly per-match pay links go out AT ONCE, whatever the hour and the
 * club's quiet hours (Kemal, 8 Dec 2026: "the payment DMs should be sent to
 * the relevant players as soon as I declare how much is the amount" and
 * "people forget to pay in the next morning"). This replaces the
 * 2026-10-21 rule that held them until quiet hours ended.
 *
 *   - `releaseMatchPayments` never sets `sendAfter`, inside quiet hours or not;
 *   - the collector's ack always says the links were sent, never "held".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const botJobs: Array<{ phone: string; text: string; sendAfter?: Date | null }> = [];
let matchRow: Record<string, unknown> | null = null;

vi.mock("../db", () => ({
  db: {
    match: {
      findUnique: async () => matchRow,
      update: async () => ({}),
    },
    user: { findUnique: async () => null },
    botJob: {
      create: async ({ data }: { data: { phone: string; text: string; sendAfter?: Date | null } }) => {
        botJobs.push(data);
        return data;
      },
    },
  },
}));
vi.mock("../short-link", () => ({ buildShortMagicLinkUrl: async () => "https://mt.test/l/pay" }));
vi.mock("../magic-link", () => ({ signMagicLinkToken: () => "token", MAGIC_LINK_TTL: { bookmark: 1, actionNudge: 1 } }));

import { releaseMatchPayments, runCollectorFeeReply, type CollectorFeeDeps } from "../payment-flow";
import { buildFeeReleasedAck } from "../dm-copy";
import type { QuietHours } from "../message-hours";

// 2026-10-21 is British Summer Time (UTC+1).
const AT_23_30 = new Date("2026-10-21T22:30:00Z");
const AT_08_10 = new Date("2026-10-21T07:10:00Z");
const AT_12_00 = new Date("2026-10-21T11:00:00Z");

const ON: QuietHours = { enabled: true, from: "23:00", to: "09:00" };
const OFF: QuietHours = { enabled: false, from: "23:00", to: "09:00" };

function squad(quiet: QuietHours, lang = "en") {
  return {
    id: "m1",
    feePerPlayer: 8,
    activity: {
      name: "Tuesday 7-a-side",
      orgId: "org",
      org: {
        paymentHolderId: "col",
        language: lang,
        quietHoursEnabled: quiet.enabled,
        quietHoursFrom: quiet.from,
        quietHoursTo: quiet.to,
        payMethodPayByBank: false,
        payMethodCard: false,
        payMethodDirect: true,
        stripeChargesEnabled: false,
      },
    },
    attendances: [
      { userId: "a", status: "CONFIRMED", paymentMethod: null, paidAt: null, user: { id: "a", name: "Ali", phoneNumber: "+447700900001" } },
      { userId: "b", status: "CONFIRMED", paymentMethod: null, paidAt: null, user: { id: "b", name: "Ben", phoneNumber: "+447700900002" } },
    ],
  };
}

beforeEach(() => {
  botJobs.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("releaseMatchPayments sends the pay links at once, whatever the hour", () => {
  it("released inside quiet hours (23:30 London): sent at once, nothing held", async () => {
    matchRow = squad(ON);
    expect(await releaseMatchPayments("m1", { now: AT_23_30 })).toBe(2);
    expect(botJobs.map((j) => j.sendAfter ?? null)).toEqual([null, null]);
  });

  it("released inside quiet hours (08:10 London): sent at once, nothing held", async () => {
    matchRow = squad(ON);
    await releaseMatchPayments("m1", { now: AT_08_10 });
    expect(botJobs.map((j) => j.sendAfter ?? null)).toEqual([null, null]);
  });

  it("12:00 London: sent at once", async () => {
    matchRow = squad(ON);
    await releaseMatchPayments("m1", { now: AT_12_00 });
    expect(botJobs.map((j) => j.sendAfter ?? null)).toEqual([null, null]);
  });

  it("quiet hours off: sent at once", async () => {
    matchRow = squad(OFF);
    await releaseMatchPayments("m1", { now: AT_23_30 });
    expect(botJobs.map((j) => j.sendAfter ?? null)).toEqual([null, null]);
  });

  it("the club's own window (21:00 to 07:30), released at 22:00: sent at once", async () => {
    matchRow = squad({ enabled: true, from: "21:00", to: "07:30" });
    await releaseMatchPayments("m1", { now: new Date("2026-10-21T21:00:00Z") });
    expect(botJobs.map((j) => j.sendAfter ?? null)).toEqual([null, null]);
  });

  it("no clock passed, real clock inside quiet hours: sent at once", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(AT_08_10);
    matchRow = squad(ON);
    await releaseMatchPayments("m1");
    expect(botJobs[0].sendAfter ?? null).toBeNull();
  });
});

function deps(_quiet: QuietHours | undefined, now: Date, lang: "en" | "tr" = "en"): CollectorFeeDeps {
  return {
    now: () => now,
    pendingMatch: async () => ({
      id: "m1",
      name: "Tuesday 7-a-side",
      feePendingConfirm: 8,
      lang,
      payMethods: ["direct"],
    }),
    headcount: async () => 12,
    judge: async () => ({ intent: "yes", amount: null, amountIs: null, confidence: 0.95, reasoning: "stub" }),
    release: async () => 12,
    cancel: async () => {},
    stage: async () => {},
  };
}

describe("the collector's ack always says the links were sent", () => {
  const SENT_EN =
    "✅ Done, sent 12 pay links at *£8* each for *Tuesday 7-a-side*. " +
    "Players pay you directly, and I'll let you know when someone says they have. I'll chase anyone who hasn't paid.";
  const SENT_TR =
    "✅ Tamam, *Tuesday 7-a-side* için kişi başı *£8* üzerinden 12 ödeme linki gönderdim. " +
    "Oyuncular doğrudan sana ödeyecek, ödediğini söyleyen olursa sana haber veririm. Ödemeyenlere ben hatırlatırım.";

  it("inside quiet hours (23:30): sent, never held (EN and TR)", async () => {
    expect((await runCollectorFeeReply("✅", deps(ON, AT_23_30)))?.reply).toBe(SENT_EN);
    expect((await runCollectorFeeReply("✅", deps(ON, AT_23_30, "tr")))?.reply).toBe(SENT_TR);
  });

  it("inside quiet hours (08:10): sent", async () => {
    expect((await runCollectorFeeReply("✅", deps(ON, AT_08_10)))?.reply).toBe(SENT_EN);
  });

  it("12:00: sent", async () => {
    expect((await runCollectorFeeReply("✅", deps(ON, AT_12_00)))?.reply).toBe(SENT_EN);
  });

  it("quiet hours off: sent, at any hour", async () => {
    expect((await runCollectorFeeReply("✅", deps(OFF, AT_23_30)))?.reply).toBe(SENT_EN);
  });

  it("no ack mentions quiet hours or a later time", async () => {
    for (const lang of ["en", "tr"] as const) {
      const r = (await runCollectorFeeReply("✅", deps({ enabled: true, from: "21:00", to: "07:30" }, AT_23_30, lang)))?.reply ?? "";
      expect(r).not.toMatch(/quiet hours|Sessiz saatler|07:30|London|Londra/);
    }
  });

  it("one link: singular", () => {
    expect(buildFeeReleasedAck({ released: 1, fee: 8, matchName: "Tuesday 7-a-side", methods: ["direct"], lang: "en" })).toContain(
      "✅ Done, sent 1 pay link at *£8* each for *Tuesday 7-a-side*.",
    );
  });
});
