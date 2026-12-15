/**
 * A reply in words to a pool offer: the I/O adapter (slices L5a and L6).
 * The rules are `reply-rules.test.ts`; the reader `reply-reader.test.ts`.
 * Here: what is loaded (only offers that REACHED him, on his number), when
 * the reader is asked at all, and that each answer goes through the tap
 * link's own writers, with every line rate-limited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  poolProfile: { findUnique: vi.fn(), updateMany: vi.fn() },
  poolOffer: { findMany: vi.fn(), findUnique: vi.fn() },
  // No friend-link places here (friend link, 2026-11-01).
  friendLink: { findMany: vi.fn(async () => []) },
  platformJob: { findMany: vi.fn() },
  attendance: { findMany: vi.fn() },
  membership: { findFirst: vi.fn(), count: vi.fn() },
  botJob: { count: vi.fn() },
  sentNotification: { create: vi.fn() },
}));
vi.mock("../../db", () => ({ db: dbMock }));
vi.mock("../../ai-budget", () => ({ withOrgAiBudget: (_k: string, fn: () => Promise<unknown>) => fn(), onboardingUserKey: (id: string) => `onboarding-user:${id}` }));
const queue = vi.hoisted(() => ({ queuePlatformDm: vi.fn() }));
vi.mock("../../platform-jobs", () => queue);
vi.mock("../links", () => ({ buildPoolManageLink: async () => "https://m/r/x", buildSignedPoolLink: async (_u: string, p: string) => `https://m${p}` }));
const reader = vi.hoisted(() => ({ readPoolReply: vi.fn() }));
vi.mock("../reply-reader", () => reader);
const writers = vi.hoisted(() => ({ acceptOffer: vi.fn(), declineOffer: vi.fn(), pullOutOfOffer: vi.fn() }));
vi.mock("../accept", () => writers);
const manage = vi.hoisted(() => ({ applyManageAction: vi.fn() }));
vi.mock("../manage", () => manage);
const details = vi.hoisted(() => ({ loadDetailsAsk: vi.fn(), saveDetailsFromWords: vi.fn(), claimDetailsReask: vi.fn() }));
vi.mock("../details", async (orig) => ({ ...(await orig<typeof import("../details")>()), ...details }));
const dmGames = vi.hoisted(() => ({ answerDmGames: vi.fn(), claimDmReplySlot: vi.fn() }));
vi.mock("../dm-games", () => dmGames);
vi.mock("../offer-facts", () => ({
  loadMatchOfferFacts: async () => ({
    club: "Newer FC",
    sport: "football",
    format: 7,
    kickoff: new Date("2026-10-27T20:00:00Z"),
    durationMins: 60,
    venueName: "Goals North Cheam",
    address: null,
    mapUrl: null,
    playStyle: null,
    members: 0,
    gamesLast8Weeks: 0,
    fee: null,
    orgId: "org-new",
    language: "en",
  }),
}));

import { answerPoolOfferReply, hasLivePoolOffer } from "../reply";

const NOW = new Date("2026-10-27T12:00:00Z");
const HIS = "447700900111";
const live = { date: new Date(NOW.getTime() + 8 * 3600_000), status: "UPCOMING", isHistorical: false };
const newOffer = {
  id: "new",
  orgId: "org-new",
  matchId: "m-new",
  outcome: null,
  sentAt: new Date(NOW.getTime() - 3600_000),
  expiresAt: new Date(NOW.getTime() + 3600_000),
  platformJobId: "j-new",
  ask: { status: "open", org: { name: "Newer FC" }, match: live },
};
const oldOffer = {
  id: "old",
  orgId: "org-old",
  matchId: "m-old",
  outcome: "expired",
  sentAt: new Date(NOW.getTime() - 5 * 3600_000),
  expiresAt: new Date(NOW.getTime() - 3600_000),
  platformJobId: "j-old",
  ask: { status: "filled", org: { name: "Older FC" }, match: live },
};
const reading = (intent: string, confidence = 0.95) => reader.readPoolReply.mockResolvedValue({ intent, confidence, reasoning: "t" });
const texts = () => queue.queuePlatformDm.mock.calls.map((c) => c[0].text as string);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_SECRET ||= "test-secret-for-reply";
  dbMock.poolProfile.findUnique.mockResolvedValue({ status: "active", language: "en", user: { phoneNumber: `+${HIS}` } });
  dbMock.poolOffer.findMany.mockResolvedValue([newOffer, oldOffer]);
  dbMock.poolOffer.findUnique.mockResolvedValue({ distanceMiles: 1.8, ask: { places: 1 } });
  dbMock.platformJob.findMany.mockResolvedValue([
    { id: "j-new", waMessageId: "wa-new", text: "⚽ *Newer FC* needs 1 player", phone: HIS },
    { id: "j-old", waMessageId: "wa-old", text: "⚽ *Older FC* needs 1 player", phone: HIS },
  ]);
  dbMock.attendance.findMany.mockResolvedValue([]);
  dbMock.membership.findFirst.mockResolvedValue(null);
  dbMock.membership.count.mockResolvedValue(0);
  dbMock.botJob.count.mockResolvedValue(0);
  dbMock.sentNotification.create.mockResolvedValue({});
  writers.acceptOffer.mockResolvedValue("in");
  writers.declineOffer.mockResolvedValue("declined");
  manage.applyManageAction.mockResolvedValue({ ok: true });
  details.loadDetailsAsk.mockResolvedValue(null);
  details.saveDetailsFromWords.mockResolvedValue(null);
  details.claimDetailsReask.mockResolvedValue(true);
  reading("neither");
  dmGames.answerDmGames.mockResolvedValue("pool-dm-games");
  dmGames.claimDmReplySlot.mockResolvedValue(true);
});

// The pool's master switch, resolved for the request (`switch-env.ts`): on.
const POOL_ON = { MT_POOL_OPEN: "1" };
const fromHim = { userId: "ali", phone: HIS, now: NOW, waMessageId: "wamid-1", env: POOL_ON };

describe("what is loaded, and when the reader is asked", () => {
  it("a club member with nothing delivered and no question about his times: null, and no model", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([]);
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    expect(await answerPoolOfferReply({ ...fromHim, text: "yes" })).toBeNull();
    expect(reader.readPoolReply).not.toHaveBeenCalled();
  });
  it("someone in no club with nothing delivered is read for his times and formats; a neither is silence", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([]);
    expect(await answerPoolOfferReply({ ...fromHim, text: "thanks!" })).toBeNull();
    expect(reader.readPoolReply).toHaveBeenCalledTimes(1);
    expect(reader.readPoolReply.mock.calls[0][1]).toMatchObject({ offers: [], quotedIndex: null });
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });
  it("an offer still open (until kickoff, Kemal 2026-11-09) is loaded however long ago it went, not only within a day", async () => {
    await answerPoolOfferReply({ ...fromHim, text: "yes" });
    const where = dbMock.poolOffer.findMany.mock.calls[0][0].where as { OR: unknown[] };
    expect(where.OR).toContainEqual({ outcome: null, ask: { status: "open", match: { date: { gt: NOW } } } });
  });
  it("no pool profile: null, and no model", async () => {
    dbMock.poolProfile.findUnique.mockResolvedValue(null);
    expect(await answerPoolOfferReply({ ...fromHim, text: "yes" })).toBeNull();
    expect(reader.readPoolReply).not.toHaveBeenCalled();
  });
  it("an offer that went to another number is not his to answer from this one", async () => {
    dbMock.platformJob.findMany.mockResolvedValue([{ id: "j-new", waMessageId: "wa-new", text: "x", phone: "447700900999" }]);
    dbMock.poolOffer.findMany.mockResolvedValue([newOffer]);
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    expect(await answerPoolOfferReply({ ...fromHim, text: "yes" })).toBeNull();
    expect(reader.readPoolReply).not.toHaveBeenCalled();
  });
  it("a member quoting the OLDER offer is read and answered about that one", async () => {
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    expect(await answerPoolOfferReply({ ...fromHim, text: "still on?", quotedId: "wa-old" })).toBe("pool-offer-gone");
    expect(reader.readPoolReply.mock.calls[0][1]).toMatchObject({ ownClub: "Sutton FC", quotedIndex: 0, offers: [{ state: "ended" }] });
    expect(texts()[0]).toContain("Older FC");
    expect(queue.queuePlatformDm.mock.calls[0][0].refId).toBe("old");
  });
  it("a member's plain DM after a club DM to him: left to his club, no model", async () => {
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    dbMock.botJob.count.mockResolvedValue(1);
    expect(await answerPoolOfferReply({ ...fromHim, text: "is Tuesday on?" })).toBeNull();
    expect(reader.readPoolReply).not.toHaveBeenCalled();
  });
  it("a member's plain 'neither' DM carries on, nothing sent", async () => {
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    expect(await answerPoolOfferReply({ ...fromHim, text: "what time do we play?" })).toBeNull();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("each answer goes through the tap link's own writers", () => {
  it("a yes from his own number: acceptOffer by words; the match details DM is acceptOffer's", async () => {
    reading("accept");
    expect(await answerPoolOfferReply({ ...fromHim, text: "yes please" })).toBe("pool-reply-accept");
    expect(writers.acceptOffer).toHaveBeenCalledWith("new", NOW, POOL_ON, "words");
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
    expect(dbMock.poolProfile.updateMany).toHaveBeenCalled();
  });
  it("a yes that lost the race: told the place has gone", async () => {
    reading("accept");
    writers.acceptOffer.mockResolvedValue("gone");
    await answerPoolOfferReply({ ...fromHim, text: "yes" });
    expect(texts()[0]).toMatch(/^Sorry, this place has gone\./);
  });
  it("a yes from a number that is not his (display-name match): nothing booked, the tap link", async () => {
    reading("accept");
    expect(await answerPoolOfferReply({ ...fromHim, phone: "447700900222", text: "yes" })).toBe("pool-offer-tap-link");
    expect(writers.acceptOffer).not.toHaveBeenCalled();
    expect(texts()[0]).toMatch(/^To answer the offer, tap the link: /);
  });
  it("a no: declineOffer by words (the 14-day cooldown is the outcome), and one thank-you", async () => {
    reading("decline");
    expect(await answerPoolOfferReply({ ...fromHim, text: "no thanks" })).toBe("pool-reply-decline");
    expect(writers.declineOffer).toHaveBeenCalledWith("new", NOW, "words");
    expect(texts()[0]).toMatch(/^Thanks for letting us know\./);
  });
  it("stop: the manage page's stop, its evidence his WhatsApp message", async () => {
    reading("stop");
    expect(await answerPoolOfferReply({ ...fromHim, text: "stop sending these" })).toBe("pool-reply-stop");
    expect(manage.applyManageAction).toHaveBeenCalledWith("ali", "stop", { now: NOW, via: { channel: "whatsapp", waMessageId: "wamid-1" } });
    expect(texts()[0]).toMatch(/^Done, I've stopped game offers\./);
  });
  it("a question: the offer's facts and the link, at most three times", async () => {
    reading("question");
    expect(await answerPoolOfferReply({ ...fromHim, text: "where is it?" })).toBe("pool-reply-facts");
    expect(texts()[0]).toMatch(/^Here's everything I know about this game:\n⚽ \*Newer FC\*/);
    expect(texts()[0]).toContain("Goals North Cheam");
    dbMock.sentNotification.create.mockRejectedValue(new Error("unique"));
    expect(await answerPoolOfferReply({ ...fromHim, text: "and parking?" })).toBeNull();
  });
  it("unsure: one re-ask with the link; unsure again: today's one line; then nothing", async () => {
    reading("accept", 0.5);
    expect(await answerPoolOfferReply({ ...fromHim, text: "hmm" })).toBe("pool-reply-reask");
    expect(texts()[0]).toMatch(/^Sorry, I didn't quite get that\./);
    dbMock.sentNotification.create.mockImplementation(async ({ data }: { data: { key: string } }) => {
      if (data.key.endsWith(":reask")) throw new Error("unique");
      return {};
    });
    expect(await answerPoolOfferReply({ ...fromHim, text: "hmm hmm" })).toBe("pool-offer-tap-link");
    dbMock.sentNotification.create.mockRejectedValue(new Error("unique"));
    expect(await answerPoolOfferReply({ ...fromHim, text: "hmm hmm hmm" })).toBeNull();
  });
  it("never throws: a failed read is the route carrying on", async () => {
    dbMock.poolOffer.findMany.mockRejectedValue(new Error("db down"));
    expect(await answerPoolOfferReply({ ...fromHim, text: "yes" })).toBeNull();
  });
});

describe("booked, and his DM is neither yes nor no (Kemal, 15 Dec 2026, T624)", () => {
  // He took the offer and holds the place (CONFIRMED, or BENCH).
  const takenOffer = { ...newOffer, outcome: "accepted" };
  const holds = (status: "CONFIRMED" | "BENCH") => {
    dbMock.attendance.findMany.mockResolvedValue([{ matchId: "m-new", status }]);
  };
  beforeEach(() => {
    dbMock.poolOffer.findMany.mockResolvedValue([takenOffer]);
    dbMock.membership.count.mockResolvedValue(1);
  });

  it("in: one 'you're in' line with the club and day, no give-back or settings link", async () => {
    holds("CONFIRMED");
    expect(await answerPoolOfferReply({ ...fromHim, text: "👍 You're in for Tue 27 Oct, 20:00 with Newer FC" })).toBe("pool-reply-booked");
    expect(texts()).toEqual(["👍 You're in for Tue 27 Oct, 20:00 with Newer FC. See you there!"]);
    expect(queue.queuePlatformDm.mock.calls[0][0].refId).toBe("new");
  });
  it("bench: the bench line", async () => {
    holds("BENCH");
    expect(await answerPoolOfferReply({ ...fromHim, text: "ok" })).toBe("pool-reply-booked");
    expect(texts()).toEqual(["👍 You're on the bench for Tue 27 Oct, 20:00 with Newer FC."]);
  });
  it("Turkish: the Turkish line", async () => {
    holds("CONFIRMED");
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "active", language: "tr", user: { phoneNumber: `+${HIS}` } });
    await answerPoolOfferReply({ ...fromHim, text: "tamam" });
    expect(texts()).toEqual(["👍 Kadrodasın: Newer FC, 27 Ekim Salı 20:00. Görüşmek üzere!"]);
  });
  it("once per place: a second neither is left to the route", async () => {
    holds("CONFIRMED");
    dbMock.sentNotification.create.mockRejectedValue(new Error("unique"));
    expect(await answerPoolOfferReply({ ...fromHim, text: "ok" })).toBeNull();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });
  it("a sure yes ('👍', 'great I'm in'): the same 'you're in' line, no details, no link, no settings footer", async () => {
    holds("CONFIRMED");
    reading("accept");
    expect(await answerPoolOfferReply({ ...fromHim, text: "👍" })).toBe("pool-reply-booked");
    expect(texts()).toEqual(["👍 You're in for Tue 27 Oct, 20:00 with Newer FC. See you there!"]);
    expect(writers.acceptOffer).not.toHaveBeenCalled();
    expect(dbMock.sentNotification.create).toHaveBeenCalledWith({ data: { key: "pool-reply:new:booked", kind: "pool-reply" } });
  });
  it("an unsure yes: the 'you're in' line, not a re-ask with links", async () => {
    holds("CONFIRMED");
    reading("accept", 0.5);
    expect(await answerPoolOfferReply({ ...fromHim, text: "great I'm in" })).toBe("pool-reply-booked");
    expect(texts()).toEqual(["👍 You're in for Tue 27 Oct, 20:00 with Newer FC. See you there!"]);
  });
  it("a neither and then a yes share one key: the line goes once per place", async () => {
    holds("CONFIRMED");
    const keys = new Set<string>();
    dbMock.sentNotification.create.mockImplementation(async ({ data }: { data: { key: string } }) => {
      if (keys.has(data.key)) throw new Error("unique");
      keys.add(data.key);
      return {};
    });
    expect(await answerPoolOfferReply({ ...fromHim, text: "ok" })).toBe("pool-reply-booked");
    reading("accept");
    expect(await answerPoolOfferReply({ ...fromHim, text: "👍" })).toBeNull();
    expect(texts()).toHaveLength(1);
  });
  it("a question about the held place keeps its details answer", async () => {
    holds("CONFIRMED");
    reading("question");
    expect(await answerPoolOfferReply({ ...fromHim, text: "where is it?" })).toBe("pool-reply-facts");
  });
  it("a sure 'can't make it' from his number still gives the place back", async () => {
    holds("CONFIRMED");
    reading("decline");
    writers.pullOutOfOffer.mockResolvedValue("declined");
    expect(await answerPoolOfferReply({ ...fromHim, text: "can't make it" })).toBe("pool-reply-pull-out");
    expect(writers.pullOutOfOffer).toHaveBeenCalledWith("new", NOW);
  });
  it("an open offer (not booked) keeps the tap link line", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([newOffer]);
    dbMock.membership.count.mockResolvedValue(0);
    expect(await answerPoolOfferReply({ ...fromHim, text: "hmm" })).toBe("pool-offer-tap-link");
    expect(texts()[0]).toMatch(/^To answer the offer, tap the link: /);
  });
  it("a 'can't make it' from a number not proved his keeps the link (nothing given back)", async () => {
    holds("CONFIRMED");
    reading("decline");
    expect(await answerPoolOfferReply({ ...fromHim, phone: "447700900222", text: "can't make it" })).toBe("pool-offer-tap-link");
    expect(writers.pullOutOfOffer).not.toHaveBeenCalled();
  });

  describe("a friend link's booked place", () => {
    const link = {
      id: "fl1",
      orgId: "org-new",
      matchId: "m-new",
      org: { name: "Newer FC" },
      match: { date: live.date, status: live.status, isHistorical: false },
    };
    beforeEach(() => {
      dbMock.poolOffer.findMany.mockResolvedValue([]);
      dbMock.friendLink.findMany.mockResolvedValue([link] as never);
      dbMock.platformJob.findMany.mockImplementation(async ({ where }: { where: { purpose?: string } }) =>
        where.purpose === "friend-booked"
          ? [{ refId: "friend-booked:fl1", waMessageId: "wa-fl", text: "✅ Your place is confirmed!", phone: HIS, sentAt: new Date(NOW.getTime() - 3600_000), createdAt: NOW }]
          : [],
      );
    });
    afterEach(() => {
      dbMock.friendLink.findMany.mockImplementation(async () => []);
    });

    it("in: the 'you're in' line, not the give-back link", async () => {
      holds("CONFIRMED");
      expect(await answerPoolOfferReply({ ...fromHim, text: "✅ Your place is confirmed! You're playing with Newer FC" })).toBe("pool-reply-booked");
      expect(texts()).toEqual(["👍 You're in for Tue 27 Oct, 20:00 with Newer FC. See you there!"]);
      expect(queue.queuePlatformDm.mock.calls[0][0].refId).toBe("friend:fl1");
    });
    it("a sure yes: the 'you're in' line, not the give-back link", async () => {
      holds("CONFIRMED");
      reading("accept");
      expect(await answerPoolOfferReply({ ...fromHim, text: "👍" })).toBe("pool-reply-booked");
      expect(texts()).toEqual(["👍 You're in for Tue 27 Oct, 20:00 with Newer FC. See you there!"]);
    });
    it("bench: the bench line", async () => {
      holds("BENCH");
      expect(await answerPoolOfferReply({ ...fromHim, text: "cheers" })).toBe("pool-reply-booked");
      expect(texts()[0]).toMatch(/^👍 You're on the bench for /);
    });
    it("a place no longer held: never the 'you're in' line (today's behaviour)", async () => {
      dbMock.attendance.findMany.mockResolvedValue([]);
      expect(await answerPoolOfferReply({ ...fromHim, text: "hmm", quotedId: "wa-fl" })).not.toBe("pool-reply-booked");
      expect(texts().some((t) => t.startsWith("👍"))).toBe(false);
    });
    it("a sure question about a held place keeps the link line (only a neither changes)", async () => {
      holds("CONFIRMED");
      reading("question");
      expect(await answerPoolOfferReply({ ...fromHim, text: "where is it?" })).toBe("pool-offer-tap-link");
      expect(texts()[0]).toMatch(/^To give your place back, open your link: /);
    });
  });
});

describe("proof by his number works for any country", () => {
  it("a Turkish number on the envelope as bare digits is his", async () => {
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "active", language: "tr", user: { phoneNumber: "+905321112233" } });
    dbMock.platformJob.findMany.mockResolvedValue([{ id: "j-new", waMessageId: "wa-new", text: "x", phone: "905321112233" }]);
    dbMock.poolOffer.findMany.mockResolvedValue([newOffer]);
    reading("accept");
    expect(await answerPoolOfferReply({ userId: "can", phone: "905321112233", text: "varım", now: NOW })).toBe("pool-reply-accept");
    expect(writers.acceptOffer).toHaveBeenCalled();
  });
});

describe("his times and formats, in his own words (2026-11-04)", () => {
  const SAID = { hours: [{ day: 2, from: "19:00", to: "24:00" }], notDays: [], formats: [5, 7], anyFormat: false, level: null, maxMiles: 10 };
  const SAVED = { days: [{ day: 2, any: false, ranges: [{ from: "19:00", to: "24:00" }] }, { day: 6, any: true, ranges: [] }], formats: [5, 7], maxMiles: 10 };
  const said = (confidence = 0.95) => reader.readPoolReply.mockResolvedValue({ intent: "details", confidence, reasoning: "t", details: SAID });
  const profileRow = {
    id: "prof-1",
    status: "active",
    language: "en",
    maxMiles: 3,
    user: { phoneNumber: `+${HIS}` },
    availability: [
      { day: 2, fromMin: 0, toMin: 1440 },
      { day: 6, fromMin: 0, toMin: 1440 },
    ],
    sports: [{ sport: "football", otherName: "", formats: [], level: null, levelText: null }],
  };
  const ASK = { sentAt: new Date(NOW.getTime() - 3600_000), text: "So I only send games that suit you: what times can you play on Tuesday and Saturday?", quoted: false };

  beforeEach(() => {
    dbMock.poolProfile.findUnique.mockResolvedValue(profileRow);
    dbMock.poolOffer.findMany.mockResolvedValue([]);
    details.loadDetailsAsk.mockResolvedValue(ASK);
    details.saveDetailsFromWords.mockResolvedValue(SAVED);
  });

  it("the reader is shown his profile and MatchTime's question, then his answer is saved and he is told what was saved", async () => {
    said();
    expect(await answerPoolOfferReply({ ...fromHim, text: "weekday evenings after 7, 5 or 7 a side" })).toBe("pool-details-saved");
    expect(details.loadDetailsAsk).toHaveBeenCalledWith("prof-1", HIS, null, true);
    expect(reader.readPoolReply.mock.calls[0][1]).toMatchObject({
      offers: [],
      detailsAsk: { sentAt: ASK.sentAt, text: ASK.text },
      quotedAsk: false,
      profile: { days: [{ day: 2, any: true }, { day: 6, any: true }], formats: [], level: null, maxMiles: 3 },
    });
    expect(details.saveDetailsFromWords).toHaveBeenCalledWith("ali", SAID, NOW);
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toMatch(/^✅ Got it, saved: Tuesday from 19:00 and Saturday any time\. Formats: 5 and 7-a-side\. Travel: up to 10 miles\./);
    expect(queue.queuePlatformDm.mock.calls[0][0]).toMatchObject({ phone: HIS, purpose: "pool-reply" });
  });

  it("a club member is read only while he answers the question, and saved the same way", async () => {
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    said();
    expect(await answerPoolOfferReply({ ...fromHim, text: "Tue and Thu from 8" })).toBe("pool-details-saved");
    expect(reader.readPoolReply.mock.calls[0][1]).toMatchObject({ ownClub: "Sutton FC" });
  });

  it("a club member's DM after his club wrote to him is his club's: no model", async () => {
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    dbMock.botJob.count.mockResolvedValue(1);
    expect(await answerPoolOfferReply({ ...fromHim, text: "Tue and Thu from 8" })).toBeNull();
    expect(reader.readPoolReply).not.toHaveBeenCalled();
  });

  it("from a number that is not his: nothing changed, nothing said", async () => {
    said();
    expect(await answerPoolOfferReply({ ...fromHim, phone: "447700900222", text: "after 7" })).toBeNull();
    expect(details.saveDetailsFromWords).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("a stopped profile's times are never saved (his own DM is read since T606, but only to answer it)", async () => {
    said();
    dbMock.poolProfile.findUnique.mockResolvedValue({ ...profileRow, status: "stopped" });
    expect(await answerPoolOfferReply({ ...fromHim, text: "after 7" })).toBeNull();
    expect(details.saveDetailsFromWords).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("a save the validator refused says nothing (never a false 'saved')", async () => {
    said();
    details.saveDetailsFromWords.mockResolvedValue(null);
    expect(await answerPoolOfferReply({ ...fromHim, text: "after 7" })).toBeNull();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("unsure: asked once what he meant, then silence", async () => {
    said(0.5);
    expect(await answerPoolOfferReply({ ...fromHim, text: "erm the usual" })).toBe("pool-details-reask");
    expect(texts()[0]).toMatch(/^Sorry, I didn't quite get that\. Which times can you play/);
    details.claimDetailsReask.mockResolvedValue(false);
    expect(await answerPoolOfferReply({ ...fromHim, text: "erm the usual again" })).toBeNull();
    expect(texts()).toHaveLength(1);
    expect(details.saveDetailsFromWords).not.toHaveBeenCalled();
  });

  it("a reply that ignores the question changes nothing and says nothing", async () => {
    reading("neither");
    expect(await answerPoolOfferReply({ ...fromHim, text: "cool, cheers" })).toBeNull();
    expect(details.saveDetailsFromWords).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("a swipe-reply to the question is shown as one", async () => {
    details.loadDetailsAsk.mockResolvedValue({ ...ASK, quoted: true });
    said();
    await answerPoolOfferReply({ ...fromHim, text: "after 7", quotedId: "wa-ask" });
    expect(details.loadDetailsAsk).toHaveBeenCalledWith("prof-1", HIS, "wa-ask", true);
    expect(reader.readPoolReply.mock.calls[0][1]).toMatchObject({ quotedAsk: true });
  });
});

describe("hasLivePoolOffer: an offer a plain yes or no may be meant for (review of 40faf6e8, 1)", () => {
  it("an open offer that went to his number: true", async () => {
    expect(await hasLivePoolOffer("ali", NOW)).toBe(true);
  });
  it("only ended offers, none, or an offer sent to another number: false", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([oldOffer]);
    expect(await hasLivePoolOffer("ali", NOW)).toBe(false);
    dbMock.poolOffer.findMany.mockResolvedValue([]);
    expect(await hasLivePoolOffer("ali", NOW)).toBe(false);
    dbMock.poolOffer.findMany.mockResolvedValue([newOffer]);
    dbMock.platformJob.findMany.mockResolvedValue([{ id: "j-new", waMessageId: "wa-new", text: "x", phone: "447700900999" }]);
    expect(await hasLivePoolOffer("ali", NOW)).toBe(false);
  });
  it("a place he holds (taken) counts: a no may be his pull-out", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([{ ...newOffer, outcome: "accepted" }]);
    dbMock.attendance.findMany.mockResolvedValue([{ matchId: "m-new" }]);
    expect(await hasLivePoolOffer("ali", NOW)).toBe(true);
  });
  it("no pool profile: false, without reading offers", async () => {
    dbMock.poolProfile.findUnique.mockResolvedValue(null);
    expect(await hasLivePoolOffer("ali", NOW)).toBe(false);
    expect(dbMock.poolOffer.findMany).not.toHaveBeenCalled();
  });
});

describe("his own DM with no live offer (T606, 14 Dec 2026)", () => {
  beforeEach(() => {
    dbMock.poolOffer.findMany.mockResolvedValue([]);
    dbMock.platformJob.findMany.mockResolvedValue([]);
  });

  it("Adam's 'Can you sign me up for this?': read with no offers, and the games near him are looked up", async () => {
    reading("play");
    expect(await answerPoolOfferReply({ ...fromHim, text: "Can you sign me up for this?" })).toBe("pool-dm-games");
    expect(reader.readPoolReply.mock.calls[0][1]).toMatchObject({ offers: [] });
    expect(dmGames.answerDmGames).toHaveBeenCalledWith(expect.objectContaining({ userId: "ali", phone: HIS, lang: "en", now: NOW }));
  });
  it("a question with nothing to be about: what MatchTime can help with, rate-limited", async () => {
    reading("question");
    expect(await answerPoolOfferReply({ ...fromHim, text: "Do you have a women's team?" })).toBe("pool-dm-cant-help");
    expect(dmGames.claimDmReplySlot).toHaveBeenCalledWith("cant-help", "ali", NOW);
    expect(texts()[0]).toContain("Sorry, I can't help with that one here.");
    dmGames.claimDmReplySlot.mockResolvedValue(false);
    expect(await answerPoolOfferReply({ ...fromHim, text: "and men's?" })).toBeNull();
    expect(queue.queuePlatformDm).toHaveBeenCalledTimes(1);
  });
  it("paused or stopped, he wants a game: the switched-off line, no games looked up", async () => {
    reading("play");
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "stopped", language: "en", user: { phoneNumber: `+${HIS}` } });
    expect(await answerPoolOfferReply({ ...fromHim, text: "any games?" })).toBe("pool-dm-profile-off");
    expect(dbMock.poolProfile.findUnique).toHaveBeenCalled();
    expect(dmGames.answerDmGames).not.toHaveBeenCalled();
  });
  it("mid sign-up (code not sent yet): never read", async () => {
    reading("play");
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "pending-verify", language: "en", user: { phoneNumber: `+${HIS}` } });
    expect(await answerPoolOfferReply({ ...fromHim, text: "any games?" })).toBeNull();
    expect(reader.readPoolReply).not.toHaveBeenCalled();
  });
  it("a club member's DM with no offer still carries on to his club, no model", async () => {
    reading("play");
    dbMock.membership.findFirst.mockResolvedValue({ org: { name: "Sutton FC" } });
    expect(await answerPoolOfferReply({ ...fromHim, text: "any games?" })).toBeNull();
    expect(reader.readPoolReply).not.toHaveBeenCalled();
  });

  // Review item 4: a booked guest keeps today's path (his guest club's Q&A).
  // His words may still be read for his times (as before T606, `detailsInScope`); a play or a question is not answered here.
  it("a booked guest (a live guest membership, e.g. added by an organiser) carries on to his club's Q&A", async () => {
    dbMock.membership.count.mockResolvedValue(1);
    for (const intent of ["play", "question"]) {
      reading(intent);
      expect(await answerPoolOfferReply({ ...fromHim, text: "where do I park?" })).toBeNull();
    }
    expect(dbMock.membership.count.mock.calls[0][0].where).toMatchObject({ userId: "ali", leftAt: null, guestMatchId: { not: null } });
    expect(dmGames.answerDmGames).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  // Review item 5: the pool's master switch.
  it("the pool's master switch off, or never resolved: carries on as before, nothing said", async () => {
    for (const env of [{ MT_POOL_OPEN: "0" }, {}, undefined]) {
      reading("play");
      expect(await answerPoolOfferReply({ ...fromHim, env, text: "any games?" })).toBeNull();
    }
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "stopped", language: "en", user: { phoneNumber: `+${HIS}` } });
    expect(await answerPoolOfferReply({ ...fromHim, env: { MT_POOL_OPEN: "0" }, text: "any games?" })).toBeNull();
    expect(dmGames.answerDmGames).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  // Review item 7: only from his own number.
  it("a sender not proved to be him (a LID, no number, or another number): no games, no can't-help, no switched-off line", async () => {
    for (const phone of [null, "123456789012345@lid", "447700900222"]) {
      reading("play");
      expect(await answerPoolOfferReply({ ...fromHim, phone, senderAltPhone: null, text: "sign me up" })).toBeNull();
      reading("question");
      expect(await answerPoolOfferReply({ ...fromHim, phone, senderAltPhone: null, text: "women's team?" })).toBeNull();
    }
    expect(dmGames.answerDmGames).not.toHaveBeenCalled();
    expect(dmGames.claimDmReplySlot).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("the envelope's alternate phone being his is proof enough", async () => {
    reading("play");
    expect(await answerPoolOfferReply({ ...fromHim, phone: "123456789012345@lid", senderAltPhone: HIS, text: "sign me up" })).toBe("pool-dm-games");
  });
});

describe("a number from a numbered list of games (T606)", () => {
  const listOffer = (id: string) => ({ ...newOffer, id, matchId: `m-${id}`, platformJobId: "j-list" });
  beforeEach(() => {
    dbMock.poolOffer.findMany.mockResolvedValue([listOffer("a"), listOffer("b"), listOffer("c")]);
    dbMock.platformJob.findMany.mockResolvedValue([{ id: "j-list", waMessageId: "wa-list", text: "Here are the next 3 games", phone: HIS, refId: "dm-games:a,b,c" }]);
  });
  it("the list is read as ONE message, and '2' takes the second game", async () => {
    reader.readPoolReply.mockResolvedValue({ intent: "accept", confidence: 0.95, reasoning: "t", pick: 2 });
    expect(await answerPoolOfferReply({ ...fromHim, text: "2" })).toBe("pool-reply-accept");
    expect(reader.readPoolReply.mock.calls[0][1].offers).toHaveLength(1);
    expect(writers.acceptOffer).toHaveBeenCalledWith("b", NOW, POOL_ON, "words");
  });
  it("QUOTING the list (every game shares its message): '2' still takes the second, never the first", async () => {
    reader.readPoolReply.mockResolvedValue({ intent: "accept", confidence: 0.95, reasoning: "t", pick: 2 });
    expect(await answerPoolOfferReply({ ...fromHim, text: "2", quotedId: "wa-list" })).toBe("pool-reply-accept");
    expect(writers.acceptOffer).toHaveBeenCalledWith("b", NOW, POOL_ON, "words");
  });
  it("QUOTING the list with a plain yes: asks which, books nothing", async () => {
    reader.readPoolReply.mockResolvedValue({ intent: "accept", confidence: 0.95, reasoning: "t", pick: 0 });
    expect(await answerPoolOfferReply({ ...fromHim, text: "yes", quotedId: "wa-list" })).toBe("pool-reply-which");
    expect(writers.acceptOffer).not.toHaveBeenCalled();
  });
  it("the picked game has gone: the 'gone' line, no other game booked", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([listOffer("a"), { ...listOffer("b"), outcome: "expired", ask: { ...newOffer.ask, status: "filled" } }, listOffer("c")]);
    reader.readPoolReply.mockResolvedValue({ intent: "accept", confidence: 0.95, reasoning: "t", pick: 2 });
    expect(await answerPoolOfferReply({ ...fromHim, text: "2", quotedId: "wa-list" })).toBe("pool-offer-gone");
    expect(writers.acceptOffer).not.toHaveBeenCalled();
  });
  it("a plain yes to the list asks which", async () => {
    reader.readPoolReply.mockResolvedValue({ intent: "accept", confidence: 0.95, reasoning: "t", pick: 0 });
    expect(await answerPoolOfferReply({ ...fromHim, text: "yes" })).toBe("pool-reply-which");
    expect(writers.acceptOffer).not.toHaveBeenCalled();
  });
});
