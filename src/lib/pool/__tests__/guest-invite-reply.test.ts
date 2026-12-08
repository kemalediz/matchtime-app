/**
 * The group invite question answered in words (Kemal, 8 Dec 2026: "typed
 * yes should be allowed"), with the database, the reader and the state
 * machine mocked:
 *
 *   the guest      his "yes please" is HIS yes only (`answerAsPlayer`
 *                  "join"): the organisers are still asked; his "no
 *                  thanks" closes it; he hears one short line
 *   the organiser  in a club with no admin group, asked by DM: a yes is the
 *                  card's own "Send the invite link" (`answerJoinRequestInHq`,
 *                  `answerAsClub`), a no the card's "Not now"
 *   never captured a plain DM when MatchTime sent him anything since the
 *                  question; a swipe-reply to another message; a reply the
 *                  reader calls neither; an organiser who is not one any
 *                  more; the flag off; a delivery read before
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  clubInvitation: { findMany: vi.fn(), findUnique: vi.fn() },
  platformJob: { findMany: vi.fn(), findFirst: vi.fn() },
  botJob: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  sentNotification: { findFirst: vi.fn(), create: vi.fn() },
  membership: { findFirst: vi.fn() },
  organisation: { findUnique: vi.fn() },
}));
vi.mock("../../db", () => ({ db }));
const reader = vi.hoisted(() => ({ readInviteReply: vi.fn() }));
vi.mock("../invite-reply-reader", async (orig) => ({ ...(await orig<typeof import("../invite-reply-reader")>()), readInviteReply: reader.readInviteReply }));
const inv = vi.hoisted(() => ({ answerAsPlayer: vi.fn(), answerAsClub: vi.fn(), invitationsAwaitingClub: vi.fn() }));
vi.mock("../club-invitation", () => inv);
const hq = vi.hoisted(() => ({ answerJoinRequestInHq: vi.fn() }));
vi.mock("../../pool-ask-words", () => hq);
const jobs = vi.hoisted(() => ({ queuePlatformDm: vi.fn() }));
vi.mock("../../platform-jobs", () => jobs);
vi.mock("../guest-group-invite-notify", () => ({ guestLanguageFor: vi.fn(async () => "en") }));
vi.mock("../../ai-budget", () => ({ withOrgAiBudget: (_org: string, fn: () => unknown) => fn() }));

import { answerGuestInviteReply } from "../guest-invite-reply";

const NOW = new Date("2026-12-09T12:00:00Z");
const ON = { GUEST_GROUP_INVITE_ENABLED: "1" };
const ASK_TEXT = "⚽ Thanks for playing with *FNF* on Tuesday 8 December ... Just reply yes or no, or answer here: https://mt.test/r/x";
const askJob = { id: "pj1", refId: "inv1", sentAt: new Date("2026-12-09T10:05:00Z"), waMessageId: "wamid-ask", text: ASK_TEXT, phone: "447700900111" };
const guestInv = { id: "inv1", orgId: "o1", userId: "u1", org: { name: "FNF", language: "en" } };

const YES = { answer: "yes", confidence: 0.97, reasoning: "yes" };
const NO = { answer: "no", confidence: 0.95, reasoning: "no" };
const NEITHER = { answer: "neither", confidence: 0, reasoning: "x" };

function guestWorld(opts: { newerBotDm?: Date; newerPlatformDm?: Date; newerScheduledDm?: Date } = {}) {
  db.clubInvitation.findMany.mockResolvedValue([guestInv]);
  db.platformJob.findMany.mockResolvedValue([askJob]);
  db.botJob.findMany.mockResolvedValue([]);
  db.botJob.findFirst.mockResolvedValue(opts.newerBotDm ? { sentAt: opts.newerBotDm } : null);
  db.platformJob.findFirst.mockResolvedValue(opts.newerPlatformDm ? { sentAt: opts.newerPlatformDm } : null);
  db.sentNotification.findFirst.mockResolvedValue(opts.newerScheduledDm ? { createdAt: opts.newerScheduledDm } : null);
}

const guestDm = (text: string, over: Record<string, unknown> = {}) =>
  answerGuestInviteReply({ userId: "u1", text, waMessageId: "wa-in-1", phones: ["447700900111"], quote: null, now: NOW, env: ON, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  db.sentNotification.create.mockResolvedValue({});
  db.clubInvitation.findMany.mockResolvedValue([]);
  db.platformJob.findMany.mockResolvedValue([]);
  db.botJob.findMany.mockResolvedValue([]);
  db.botJob.findFirst.mockResolvedValue(null);
  db.platformJob.findFirst.mockResolvedValue(null);
  db.sentNotification.findFirst.mockResolvedValue(null);
  jobs.queuePlatformDm.mockResolvedValue({ id: "pjx", channel: "baileys" });
});

describe("the guest answers in words", () => {
  it("'yes please' is his yes only: answerAsPlayer join, then one line saying the organisers were asked", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    const r = await guestDm("yes please");
    expect(r).toMatchObject({ handled: "guest-invite-yes", invitationId: "inv1", outcome: "waiting-club" });
    expect(inv.answerAsPlayer).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv1", userId: "u1", answer: "join", env: ON }));
    // Never the club's side: no link path of its own.
    expect(inv.answerAsClub).not.toHaveBeenCalled();
    expect(hq.answerJoinRequestInHq).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).toHaveBeenCalledWith(expect.objectContaining({ phone: "447700900111", purpose: "club-invite-reply", refId: "inv1" }));
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toContain("*FNF*");
  });

  it("the reader sees his own question, the club, and that it was a plain message", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(NEITHER);
    await guestDm("sure");
    const [text, ctx] = reader.readInviteReply.mock.calls[0];
    expect(text).toBe("sure");
    expect(ctx).toMatchObject({ role: "guest", club: "FNF", quoted: false, askedAt: askJob.sentAt });
    expect(ctx.question).toContain("<link>");
  });

  it("when the organisers already said yes, the link (or his number) is on its way: no extra line", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("link-sent");
    expect(await guestDm("yes")).toMatchObject({ handled: "guest-invite-yes", outcome: "link-sent" });
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("'no thanks' closes it, with one kind line", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(NO);
    inv.answerAsPlayer.mockResolvedValue("declined");
    expect(await guestDm("no thanks")).toMatchObject({ handled: "guest-invite-no", outcome: "declined" });
    expect(inv.answerAsPlayer).toHaveBeenCalledWith(expect.objectContaining({ answer: "no" }));
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toContain("No problem");
  });

  it("a reply that is not clearly yes or no leaves the question open and falls through", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(NEITHER);
    expect(await guestDm("how many are in the group?")).toBeNull();
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("a swipe-reply to the question is read even when MatchTime sent him something since", async () => {
    guestWorld({ newerBotDm: new Date("2026-12-09T11:00:00Z") });
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    const r = await guestDm("yes", { quote: { id: "wamid-ask", text: null, botJobId: null } });
    expect(r).toMatchObject({ handled: "guest-invite-yes" });
    expect(reader.readInviteReply.mock.calls[0][1]).toMatchObject({ quoted: true });
  });
});

describe("never capturing a reply meant for something else", () => {
  it.each([
    ["a club DM (a game reminder, a bench offer)", { newerBotDm: new Date("2026-12-09T11:00:00Z") }],
    ["a platform DM (a pool offer)", { newerPlatformDm: new Date("2026-12-09T11:00:00Z") }],
    ["a scheduled DM (a tentative follow-up)", { newerScheduledDm: new Date("2026-12-09T11:00:00Z") }],
  ])("a plain DM after %s is not read: no model call", async (_why, world) => {
    guestWorld(world);
    expect(await guestDm("I'm out")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("a swipe-reply to another message is not read", async () => {
    guestWorld();
    expect(await guestDm("yes", { quote: { id: "wamid-other", text: "Are you IN for Thursday?", botJobId: null } })).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("nobody with an open question: two reads and no model", async () => {
    expect(await guestDm("yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("with the flag off nothing is read at all", async () => {
    guestWorld();
    expect(await guestDm("yes", { env: { GUEST_GROUP_INVITE_ENABLED: "0" } })).toBeNull();
    expect(db.clubInvitation.findMany).not.toHaveBeenCalled();
  });

  it("only a question that went to the number this DM came from", async () => {
    guestWorld();
    await guestDm("yes", { phones: ["447700900999"] });
    expect(db.platformJob.findMany.mock.calls[0][0].where.phone).toEqual({ in: ["447700900999"] });
  });

  it("no number on the envelope: nothing (the DM itself is the proof it is his)", async () => {
    guestWorld();
    expect(await guestDm("yes", { phones: [null, undefined] })).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("one delivery is read once", async () => {
    guestWorld();
    db.sentNotification.create.mockRejectedValue(Object.assign(new Error("dupe"), { code: "P2002" }));
    expect(await guestDm("yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });
});

describe("an organiser asked by DM answers in words", () => {
  const notice = { id: "bj1", aboutKey: "guest-join:inv1", sentAt: new Date("2026-12-09T10:30:00Z"), text: "🙋 Sidney B (a guest) played ...", orgId: "o1" };
  const waiting = { id: "inv1", orgId: "o1", userId: "g1", status: "open", origin: "guest-after-game", playerYesAt: new Date("2026-12-09T10:20:00Z"), clubYesAt: null };

  function organiserWorld(over: { member?: unknown; inv?: unknown } = {}) {
    db.botJob.findMany.mockResolvedValue([notice]);
    db.clubInvitation.findUnique.mockResolvedValue(over.inv === undefined ? waiting : over.inv);
    db.membership.findFirst.mockResolvedValue(over.member === undefined ? { role: "OWNER" } : over.member);
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en" });
    inv.invitationsAwaitingClub.mockResolvedValue([{ id: "inv1", userId: "g1", name: "Sidney B" }]);
  }
  const orgDm = (text: string, over: Record<string, unknown> = {}) =>
    answerGuestInviteReply({ userId: "owner1", text, waMessageId: "wa-in-2", phones: ["447700900222"], quote: null, now: NOW, env: ON, ...over });

  it("a yes is the card's own Send the invite link, and he hears its line", async () => {
    organiserWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    hq.answerJoinRequestInHq.mockResolvedValue({ outcome: "hq-join-approved", replyText: "✅ Thanks, sorting out Sidney B's invite to the group." });
    const r = await orgDm("yes go ahead");
    expect(r).toMatchObject({ handled: "guest-invite-club-yes", invitationId: "inv1", outcome: "hq-join-approved" });
    expect(hq.answerJoinRequestInHq).toHaveBeenCalledWith(expect.objectContaining({ orgId: "o1", invitationId: "inv1", actorId: "owner1", env: ON }));
    expect(db.botJob.create).toHaveBeenCalledWith({ data: expect.objectContaining({ orgId: "o1", kind: "dm", phone: "447700900222", text: expect.stringContaining("Sidney B") }) });
    // The reader is never shown the guest's name.
    const ctx = reader.readInviteReply.mock.calls[0][1];
    expect(ctx.role).toBe("organiser");
    expect(ctx.question).not.toContain("Sidney");
  });

  it("a no is the card's Not now (answerAsClub no); the guest is not told", async () => {
    organiserWorld();
    reader.readInviteReply.mockResolvedValue(NO);
    inv.answerAsClub.mockResolvedValue({ ok: true, state: "declined" });
    const r = await orgDm("no leave it");
    expect(r).toMatchObject({ handled: "guest-invite-club-no", invitationId: "inv1" });
    expect(inv.answerAsClub).toHaveBeenCalledWith(expect.objectContaining({ orgId: "o1", userId: "g1", actorId: "owner1", answer: "no", env: ON }));
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(db.botJob.create.mock.calls[0][0].data.text).toContain("Sidney B");
  });

  it("someone who is no longer an owner or admin of the club: not read", async () => {
    organiserWorld({ member: null });
    expect(await orgDm("yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("a question no longer waiting for the club (answered on the card): not read", async () => {
    organiserWorld({ inv: { ...waiting, clubYesAt: new Date() } });
    expect(await orgDm("yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("a swipe-reply finds the notice by its message", async () => {
    organiserWorld();
    db.botJob.findFirst.mockResolvedValue({ sentAt: new Date("2026-12-09T11:30:00Z") });
    reader.readInviteReply.mockResolvedValue(YES);
    hq.answerJoinRequestInHq.mockResolvedValue({ outcome: "hq-join-link-sent", replyText: "ok" });
    expect(await orgDm("yes", { quote: { id: "x", text: null, botJobId: "bj1" } })).toMatchObject({ handled: "guest-invite-club-yes" });
  });
});
