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
  sentNotification: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  membership: { findFirst: vi.fn() },
  organisation: { findUnique: vi.fn() },
}));
vi.mock("../../db", () => ({ db }));
const reader = vi.hoisted(() => ({ readInviteReply: vi.fn() }));
vi.mock("../invite-reply-reader", async (orig) => ({ ...(await orig<typeof import("../invite-reply-reader")>()), readInviteReply: reader.readInviteReply }));
const inv = vi.hoisted(() => ({ answerAsPlayer: vi.fn(), answerAsClub: vi.fn(), invitationsAwaitingClub: vi.fn(), takeBackLater: vi.fn() }));
vi.mock("../club-invitation", () => inv);
const hq = vi.hoisted(() => ({ answerJoinRequestInHq: vi.fn() }));
vi.mock("../../pool-ask-words", () => hq);
const jobs = vi.hoisted(() => ({ queuePlatformDm: vi.fn() }));
vi.mock("../../platform-jobs", () => jobs);
vi.mock("../guest-group-invite-notify", () => ({ guestLanguageFor: vi.fn(async () => "en") }));
vi.mock("../../ai-budget", () => ({ withOrgAiBudget: (_org: string, fn: () => unknown) => fn() }));
vi.mock("../links", () => ({ buildPoolInvitationsLink: vi.fn(async () => "https://mt.test/r/inv") }));
const offers = vi.hoisted(() => ({ hasLivePoolOffer: vi.fn(async () => false) }));
vi.mock("../reply", () => offers);

import { answerGuestInviteReply, dmAnswersInviteQuestion } from "../guest-invite-reply";

const NOW = new Date("2026-12-09T12:00:00Z");
const ON = { GUEST_GROUP_INVITE_ENABLED: "1" };
const ASK_TEXT = "⚽ Thanks for playing with *FNF* on Tuesday 8 December ... Just reply yes or no, or answer here: https://mt.test/r/x";
const askJob = { id: "pj1", refId: "inv1", sentAt: new Date("2026-12-09T10:05:00Z"), waMessageId: "wamid-ask", text: ASK_TEXT, phone: "447700900111" };
const guestInv = { id: "inv1", orgId: "o1", userId: "u1", status: "open", origin: "guest-after-game", org: { name: "FNF", language: "en" } };

const YES = { answer: "yes", confidence: 0.97, reasoning: "yes" };
const NO = { answer: "no", confidence: 0.95, reasoning: "no" };
const NEITHER = { answer: "neither", confidence: 0, reasoning: "x" };
const LATER = { answer: "later", confidence: 0.92, reasoning: "not now" };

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
  offers.hasLivePoolOffer.mockResolvedValue(false);
  db.sentNotification.create.mockResolvedValue({});
  db.sentNotification.deleteMany.mockResolvedValue({ count: 1 });
  db.membership.findFirst.mockResolvedValue(null);
  db.clubInvitation.findMany.mockResolvedValue([]);
  db.platformJob.findMany.mockResolvedValue([]);
  db.botJob.findMany.mockResolvedValue([]);
  db.botJob.findFirst.mockResolvedValue(null);
  db.platformJob.findFirst.mockResolvedValue(null);
  db.sentNotification.findFirst.mockResolvedValue(null);
  db.sentNotification.findMany.mockResolvedValue([]);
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

  it("'not now' closes it as a later: asked again after his next game, one line saying so (Kemal, 8 Dec)", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(LATER);
    inv.answerAsPlayer.mockResolvedValue("later");
    expect(await guestDm("not now")).toMatchObject({ handled: "guest-invite-later", outcome: "later" });
    expect(inv.answerAsPlayer).toHaveBeenCalledWith(expect.objectContaining({ answer: "later" }));
    expect(jobs.queuePlatformDm.mock.calls[0][0]).toMatchObject({ purpose: "club-invite-reply", refId: "inv1" });
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toMatch(/^👍 No problem, I'll ask again after your next game with \*.+\*\.$/);
    expect(db.sentNotification.deleteMany).not.toHaveBeenCalled();
  });

  it("'not now' on the last ask: the line promises nothing more", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(LATER);
    inv.answerAsPlayer.mockResolvedValue("later-last");
    expect(await guestDm("maybe later")).toMatchObject({ handled: "guest-invite-later", outcome: "later-last" });
    const text = jobs.queuePlatformDm.mock.calls[0][0].text as string;
    expect(text).toContain("won't ask again");
    expect(text).not.toContain("ask again after");
  });

  it("a reply that is not clearly yes or no leaves the question open and falls through (its read marker taken back)", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(NEITHER);
    expect(await guestDm("how many are in the group?")).toBeNull();
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-reply:wa-in-1" } });
  });

  it.each(["closed", "member", "not-yours"])("answerAsPlayer says %s: not swallowed, the DM falls through", async (result) => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue(result);
    expect(await guestDm("yes")).toBeNull();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(db.sentNotification.deleteMany).toHaveBeenCalled();
  });

  it("his line goes to the number the question was sent to, not the envelope's first phone", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    await guestDm("yes", { phones: ["447700900999", "447700900111"] });
    expect(jobs.queuePlatformDm.mock.calls[0][0].phone).toBe("447700900111");
  });

  it("two clubs' questions open and a plain yes: nothing is answered, he is asked which", async () => {
    db.clubInvitation.findMany.mockResolvedValue([guestInv, { ...guestInv, id: "inv2", orgId: "o2", org: { name: "Vets", language: "en" } }]);
    db.platformJob.findMany.mockResolvedValue([askJob, { ...askJob, id: "pj2", refId: "inv2", sentAt: new Date("2026-12-09T09:00:00Z"), waMessageId: "wamid-ask2" }]);
    reader.readInviteReply.mockResolvedValue(YES);
    expect(await guestDm("yes")).toMatchObject({ handled: "guest-invite-which" });
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toContain("more than one club");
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

  it("with the guest flag off a guest's question is not read (only the pool's own questions are looked for)", async () => {
    guestWorld();
    expect(await guestDm("yes", { env: { GUEST_GROUP_INVITE_ENABLED: "0" } })).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
    const where = db.clubInvitation.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).not.toContain("guest-after-game");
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

  it("a re-delivery of a DM handled here is answered duplicate (never passed on to the Q&A), with no read", async () => {
    guestWorld();
    db.sentNotification.create.mockRejectedValue(Object.assign(new Error("dupe"), { code: "P2002" }));
    expect(await guestDm("yes")).toMatchObject({ handled: "guest-invite-duplicate", invitationId: "inv1" });
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("someone who is no owner or admin anywhere: the organisers' DM copies are never read", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(NEITHER);
    await guestDm("hello");
    expect(db.botJob.findMany).not.toHaveBeenCalled();
  });
});

describe("an organiser asked by DM answers in words", () => {
  const notice = { id: "bj1", aboutKey: "guest-join:inv1", sentAt: new Date("2026-12-09T10:30:00Z"), text: "🙋 Sidney B (a guest) played ...", orgId: "o1", phone: "447700900222" };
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

  it("BOTH-AGREE: two guests waiting and a plain 'yes for Sidney': nobody is approved, he is asked to swipe-reply or tap the card", async () => {
    organiserWorld();
    const ali = { ...notice, id: "bj2", aboutKey: "guest-join:inv2", sentAt: new Date("2026-12-09T11:00:00Z"), text: "🙋 Ali K (a guest) played ..." };
    db.botJob.findMany.mockResolvedValue([notice, ali]);
    db.clubInvitation.findUnique.mockResolvedValue({ ...waiting, id: "inv2" });
    db.clubInvitation.findMany.mockResolvedValue([waiting, { ...waiting, id: "inv2" }]);
    reader.readInviteReply.mockResolvedValue(YES);
    const r = await orgDm("yes for Sidney");
    expect(r).toMatchObject({ handled: "guest-invite-which" });
    expect(hq.answerJoinRequestInHq).not.toHaveBeenCalled();
    expect(inv.answerAsClub).not.toHaveBeenCalled();
    const line = db.botJob.create.mock.calls[0][0].data;
    expect(line).toMatchObject({ orgId: "o1", phone: "447700900222" });
    expect(line.text).toContain("more than one guest");
  });

  it("two guests waiting, but he swipe-replied to Sidney's message: Sidney's is answered", async () => {
    organiserWorld();
    const ali = { ...notice, id: "bj2", aboutKey: "guest-join:inv2", sentAt: new Date("2026-12-09T11:00:00Z") };
    db.botJob.findMany.mockResolvedValue([notice, ali]);
    db.clubInvitation.findMany.mockResolvedValue([waiting, { ...waiting, id: "inv2" }]);
    reader.readInviteReply.mockResolvedValue(YES);
    hq.answerJoinRequestInHq.mockResolvedValue({ outcome: "hq-join-approved", replyText: "ok" });
    expect(await orgDm("yes", { quote: { id: "x", text: null, botJobId: "bj1" } })).toMatchObject({ handled: "guest-invite-club-yes", invitationId: "inv1" });
    expect(hq.answerJoinRequestInHq).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv1" }));
  });

  it("one waiting, one already answered on the card: a plain yes is for the one still waiting", async () => {
    organiserWorld();
    const ali = { ...notice, id: "bj2", aboutKey: "guest-join:inv2", sentAt: new Date("2026-12-09T09:00:00Z") };
    db.botJob.findMany.mockResolvedValue([notice, ali]);
    db.clubInvitation.findMany.mockResolvedValue([waiting, { ...waiting, id: "inv2", clubYesAt: new Date() }]);
    reader.readInviteReply.mockResolvedValue(YES);
    hq.answerJoinRequestInHq.mockResolvedValue({ outcome: "hq-join-approved", replyText: "ok" });
    expect(await orgDm("yes")).toMatchObject({ handled: "guest-invite-club-yes", invitationId: "inv1" });
  });

  it("a swipe-reply finds the notice by its message", async () => {
    organiserWorld();
    db.botJob.findFirst.mockResolvedValue({ sentAt: new Date("2026-12-09T11:30:00Z") });
    reader.readInviteReply.mockResolvedValue(YES);
    hq.answerJoinRequestInHq.mockResolvedValue({ outcome: "hq-join-link-sent", replyText: "ok" });
    expect(await orgDm("yes", { quote: { id: "x", text: null, botJobId: "bj1" } })).toMatchObject({ handled: "guest-invite-club-yes" });
  });
});

describe("the bench-offer guard: is this DM an answer to an invite question?", () => {
  it("yes when the question is the newest DM to him", async () => {
    guestWorld();
    expect(await dmAnswersInviteQuestion({ userId: "u1", phones: ["447700900111"], quote: null, now: NOW, env: ON })).toBe(true);
  });
  it("no once anything was sent to him since (the bench offer itself)", async () => {
    guestWorld({ newerBotDm: new Date("2026-12-09T11:00:00Z") });
    expect(await dmAnswersInviteQuestion({ userId: "u1", phones: ["447700900111"], quote: null, now: NOW, env: ON })).toBe(false);
  });
  it("no for a guest's question with the guest flag off", async () => {
    guestWorld();
    expect(await dmAnswersInviteQuestion({ userId: "u1", phones: ["447700900111"], quote: null, now: NOW, env: { GUEST_GROUP_INVITE_ENABLED: "0" } })).toBe(false);
  });
  it("no on a failed read (the bench offer carries on as before)", async () => {
    db.clubInvitation.findMany.mockRejectedValue(new Error("db down"));
    expect(await dmAnswersInviteQuestion({ userId: "u1", phones: ["447700900111"], quote: null, now: NOW, env: ON })).toBe(false);
  });
});

describe("taking back a not now within 24 hours (Kemal, 8 Dec 2026)", () => {
  const SAID = new Date("2026-12-09T10:30:00Z");
  const ACK = "👍 No problem, I'll ask again after your next game with *FNF*.";
  const ackJob = { id: "pj-ack", refId: "inv1", purpose: "club-invite-reply", sentAt: new Date("2026-12-09T10:31:00Z"), waMessageId: "wamid-ack", text: ACK, phone: "447700900111" };
  const laterInv = { ...guestInv, status: "declined", declinedBy: "player", closedAt: SAID };

  function laterWorld(opts: { closedAt?: Date; marker?: boolean; newerPlatformDm?: Date } = {}) {
    db.clubInvitation.findMany.mockResolvedValue([{ ...laterInv, closedAt: opts.closedAt ?? SAID }]);
    db.platformJob.findMany.mockResolvedValue([{ ...askJob, purpose: "club-invite-ask" }, ackJob]);
    db.sentNotification.findMany.mockResolvedValue(opts.marker === false ? [] : [{ key: "guest-invite-later:inv1" }]);
    db.platformJob.findFirst.mockResolvedValue(opts.newerPlatformDm ? { sentAt: opts.newerPlatformDm } : null);
  }

  it("'actually no, don't ask again': a firm no, the marker removed, one line that he won't be asked again", async () => {
    laterWorld();
    reader.readInviteReply.mockResolvedValue(NO);
    inv.takeBackLater.mockResolvedValue("declined");
    const r = await guestDm("actually no, don't ask again");
    expect(r).toMatchObject({ handled: "guest-invite-firm-no", invitationId: "inv1", outcome: "declined" });
    expect(inv.takeBackLater).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv1", userId: "u1", answer: "no", env: ON }));
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm.mock.calls[0][0]).toMatchObject({ phone: "447700900111", purpose: "club-invite-reply", refId: "inv1" });
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toBe("👍 Got it, I won't ask you again. Thanks for playing with *FNF*.");
  });

  it("'actually yes, add me': reopened as his yes, and the organisers asked as in the normal yes", async () => {
    laterWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.takeBackLater.mockResolvedValue("waiting-club");
    expect(await guestDm("actually yes, add me")).toMatchObject({ handled: "guest-invite-yes", outcome: "waiting-club" });
    expect(inv.takeBackLater).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv1", answer: "join" }));
    expect(inv.answerAsClub).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toContain("organisers");
  });

  it("the reader is told he said not now and what MatchTime replied", async () => {
    laterWorld();
    reader.readInviteReply.mockResolvedValue(NEITHER);
    await guestDm("ok thanks");
    const ctx = reader.readInviteReply.mock.calls[0][1];
    expect(ctx).toMatchObject({ role: "guest", club: "FNF", askedAt: askJob.sentAt, earlier: { answer: "later", at: SAID, reply: ACK } });
    expect(ctx.question).toContain("<link>");
  });

  it("'ok thanks' (neither) or a second not now: nothing changes, the DM carries on", async () => {
    laterWorld();
    reader.readInviteReply.mockResolvedValue(NEITHER);
    expect(await guestDm("ok thanks")).toBeNull();
    reader.readInviteReply.mockResolvedValue(LATER);
    expect(await guestDm("yeah not now", { waMessageId: "wa-in-2" })).toBeNull();
    expect(inv.takeBackLater).not.toHaveBeenCalled();
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-reply:wa-in-2" } });
  });

  it("a swipe-reply to MatchTime's not now reply counts as about it", async () => {
    laterWorld({ newerPlatformDm: new Date("2026-12-09T11:30:00Z") });
    reader.readInviteReply.mockResolvedValue(NO);
    inv.takeBackLater.mockResolvedValue("declined");
    expect(await guestDm("no actually", { quote: { id: "wamid-ack", text: null, botJobId: null } })).toMatchObject({ handled: "guest-invite-firm-no" });
    expect(reader.readInviteReply.mock.calls[0][1]).toMatchObject({ quoted: true });
  });

  it("a plain DM when MatchTime sent him something after its reply: not read", async () => {
    laterWorld({ newerPlatformDm: new Date("2026-12-09T11:30:00Z") });
    expect(await guestDm("no")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("more than 24 hours after his not now, or with no not now marker (a firm no): not read", async () => {
    laterWorld({ closedAt: new Date(NOW.getTime() - 25 * 3600_000) });
    expect(await guestDm("actually yes")).toBeNull();
    laterWorld({ marker: false });
    expect(await guestDm("actually yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
  });

  it("the take-back lost a race (closed): the DM carries on, the delivery marker released", async () => {
    laterWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.takeBackLater.mockResolvedValue("closed");
    expect(await guestDm("actually yes")).toBeNull();
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-reply:wa-in-1" } });
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  function withOpenVets() {
    db.clubInvitation.findMany.mockResolvedValue([laterInv, { id: "inv2", orgId: "o2", userId: "u1", status: "open", origin: "guest-after-game", org: { name: "Vets", language: "en" } }]);
    db.platformJob.findMany.mockResolvedValue([
      { ...askJob, purpose: "club-invite-ask" },
      ackJob,
      { ...askJob, purpose: "club-invite-ask", id: "pj2", refId: "inv2", sentAt: new Date("2026-12-09T09:00:00Z"), waMessageId: "wamid-ask2", text: "Vets question" },
    ]);
    db.sentNotification.findMany.mockResolvedValue([{ key: "guest-invite-later:inv1" }]);
  }

  it("another club's question genuinely open and a plain yes: it goes to that open question, never 'which one?'", async () => {
    withOpenVets();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    expect(await guestDm("yes")).toMatchObject({ handled: "guest-invite-yes", invitationId: "inv2" });
    expect(inv.answerAsPlayer).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv2", answer: "join" }));
    expect(inv.takeBackLater).not.toHaveBeenCalled();
    expect(reader.readInviteReply.mock.calls[0][1].earlier).toBeUndefined();
  });

  it("another club's question open, but a swipe-reply to MatchTime's not now reply: the take-back", async () => {
    withOpenVets();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.takeBackLater.mockResolvedValue("waiting-club");
    expect(await guestDm("actually yes", { quote: { id: "wamid-ack", text: null, botJobId: null } })).toMatchObject({ handled: "guest-invite-yes", invitationId: "inv1" });
    expect(inv.takeBackLater).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv1", answer: "join" }));
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
  });

  it("two clubs' not now answers and a plain reply: neither is taken back (never 'which one?')", async () => {
    db.clubInvitation.findMany.mockResolvedValue([laterInv, { ...laterInv, id: "inv2", orgId: "o2", org: { name: "Vets", language: "en" } }]);
    db.platformJob.findMany.mockResolvedValue([
      { ...askJob, purpose: "club-invite-ask" },
      ackJob,
      { ...askJob, purpose: "club-invite-ask", id: "pj2", refId: "inv2", waMessageId: "wamid-ask2" },
      { ...ackJob, id: "pj-ack2", refId: "inv2", waMessageId: "wamid-ack2" },
    ]);
    db.sentNotification.findMany.mockResolvedValue([{ key: "guest-invite-later:inv1" }, { key: "guest-invite-later:inv2" }]);
    expect(await guestDm("actually yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("a bench offer and a pool offer sent between the question and his not now: a plain yes or no stays theirs", async () => {
    laterWorld();
    // The bench offer (a club BotJob) at 10:20, a pool offer (a platform job) at 10:25,
    // his not now at 10:30, MatchTime's reply to it at 10:31.
    db.botJob.findFirst.mockResolvedValue({ sentAt: new Date("2026-12-09T10:20:00Z") });
    db.platformJob.findFirst.mockResolvedValue({ sentAt: new Date("2026-12-09T10:25:00Z") });
    expect(await guestDm("yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
    expect(await dmAnswersInviteQuestion({ userId: "u1", phones: ["447700900111"], quote: null, now: NOW, env: ON })).toBe(false);
    // Only MatchTime's own not now reply is set aside as "something newer".
    const excluded = db.platformJob.findFirst.mock.calls[0][0].where.id.notIn as string[];
    expect(excluded.sort()).toEqual(["pj-ack", "pj1"]);
    // A swipe-reply to either message is still his answer.
    reader.readInviteReply.mockResolvedValue(NO);
    inv.takeBackLater.mockResolvedValue("declined");
    expect(await guestDm("no actually", { waMessageId: "wa-in-3", quote: { id: "wamid-ask", text: null, botJobId: null } })).toMatchObject({ handled: "guest-invite-firm-no" });
    expect(await guestDm("no actually", { waMessageId: "wa-in-4", quote: { id: "wamid-ack", text: null, botJobId: null } })).toMatchObject({ handled: "guest-invite-firm-no" });
  });

  it("the bench-offer guard sees it too", async () => {
    laterWorld();
    expect(await dmAnswersInviteQuestion({ userId: "u1", phones: ["447700900111"], quote: null, now: NOW, env: ON })).toBe(true);
  });
});

describe("a failure after the delivery marker is written (review finding)", () => {
  it("the marker is released, so a redelivery is read again rather than answered duplicate", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockRejectedValue(new Error("transaction failed"));
    expect(await guestDm("yes")).toBeNull();
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-reply:wa-in-1" } });
  });

  it("committed, then the reply DM failed: the marker is released too (a re-delivery finds nothing open and carries on)", async () => {
    guestWorld();
    reader.readInviteReply.mockResolvedValue(NO);
    inv.answerAsPlayer.mockResolvedValue("declined");
    jobs.queuePlatformDm.mockRejectedValue(new Error("queue down"));
    expect(await guestDm("no thanks")).toBeNull();
    expect(inv.answerAsPlayer).toHaveBeenCalledTimes(1);
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-reply:wa-in-1" } });
  });

  it("a failure before the marker was written never deletes someone else's marker", async () => {
    db.clubInvitation.findMany.mockRejectedValue(new Error("db down"));
    expect(await guestDm("yes")).toBeNull();
    expect(db.sentNotification.deleteMany).not.toHaveBeenCalled();
  });
});

describe("the pool's own club invitation answered in words (Liam, Sutton FC, 10 Dec 2026)", () => {
  // The after-game question on 9 Dec 09:00 and the daily reminder on 10 Dec
  // 09:01; his plain "Yes" at 13:23.
  const NOW_LIAM = new Date("2026-12-10T13:23:00Z");
  const PHONE = "447700900333";
  const ASK = "Enjoyed the game with *Sutton Football Club* on Tue 8 Dec? Want to join their group for future games? Answer here: https://mt.test/r/a";
  const REMIND = "Still keen to join *Sutton Football Club*'s group for future games? Tap Yes or No here: https://mt.test/r/b";
  const askPj = { id: "pj-ask", refId: "inv-l", purpose: "club-invite-ask", sentAt: new Date("2026-12-09T09:00:00Z"), waMessageId: "wamid-l-ask", text: ASK, phone: PHONE };
  const remindPj = { id: "pj-rem", refId: "inv-l", purpose: "club-invite-reminder", sentAt: new Date("2026-12-10T09:01:00Z"), waMessageId: "wamid-l-rem", text: REMIND, phone: PHONE };
  const poolInv = { id: "inv-l", orgId: "sfc", userId: "liam", status: "open", origin: "after-game", org: { name: "Sutton Football Club", language: "en" } };
  const OFF = { GUEST_GROUP_INVITE_ENABLED: "0" };
  const POOL_ENV = { ...OFF, MT_POOL_TEST_RESOLVED: "1" };
  const poolEnv = vi.fn(async () => POOL_ENV);

  function poolWorld(opts: { inv?: Record<string, unknown>; jobs?: unknown[]; newerPlatformDm?: Date; newerBotDm?: Date } = {}) {
    db.clubInvitation.findMany.mockResolvedValue([{ ...poolInv, ...(opts.inv ?? {}) }]);
    db.platformJob.findMany.mockResolvedValue(opts.jobs ?? [askPj, remindPj]);
    db.platformJob.findFirst.mockResolvedValue(opts.newerPlatformDm ? { sentAt: opts.newerPlatformDm } : null);
    db.botJob.findFirst.mockResolvedValue(opts.newerBotDm ? { sentAt: opts.newerBotDm } : null);
  }
  const liamDm = (text: string, over: Record<string, unknown> = {}) =>
    answerGuestInviteReply({ userId: "liam", text, waMessageId: "wa-liam", phones: [PHONE], quote: null, now: NOW_LIAM, env: OFF, poolEnv, ...over });

  beforeEach(() => poolEnv.mockClear());

  it("his plain 'Yes' after the reminder is his Join tap: answerAsPlayer join on the pool's resolved switch, one line that the organisers were asked", async () => {
    poolWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    const r = await liamDm("Yes");
    expect(r).toMatchObject({ handled: "guest-invite-yes", invitationId: "inv-l", outcome: "waiting-club" });
    expect(inv.answerAsPlayer).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv-l", userId: "liam", answer: "join", env: POOL_ENV }));
    expect(poolEnv).toHaveBeenCalled();
    expect(jobs.queuePlatformDm).toHaveBeenCalledTimes(1);
    expect(jobs.queuePlatformDm.mock.calls[0][0]).toMatchObject({ phone: PHONE, purpose: "club-invite-reply", refId: "inv-l" });
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toBe("👍 Great, I've asked *Sutton Football Club*'s organisers. If they'd like you in the group, I'll let you know here.");
  });

  it("the question and the reminder are one invitation: never 'which one?'; the reader sees the newest (the reminder), links hidden", async () => {
    poolWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    await liamDm("Yes");
    const ctx = reader.readInviteReply.mock.calls[0][1];
    expect(ctx).toMatchObject({ role: "guest", club: "Sutton Football Club", quoted: false, askedAt: remindPj.sentAt });
    expect(ctx.question).toContain("Still keen to join");
    expect(ctx.question).toContain("<link>");
  });

  it("looks for the pool's origins and reads the reminder as a question; MatchTime's question and reminder are never 'another DM'", async () => {
    poolWorld();
    reader.readInviteReply.mockResolvedValue(NEITHER);
    await liamDm("Yes");
    const invWhere = JSON.stringify(db.clubInvitation.findMany.mock.calls[0][0].where);
    expect(invWhere).toContain("after-game");
    expect(invWhere).not.toContain("organiser");
    expect(db.platformJob.findMany.mock.calls[0][0].where.purpose.in).toEqual(expect.arrayContaining(["club-invite-ask", "club-invite-reminder"]));
    const excluded = db.platformJob.findFirst.mock.calls[0][0].where.id.notIn as string[];
    expect([...excluded].sort()).toEqual(["pj-ask", "pj-rem"]);
  });

  it("'no thanks' is his No thanks, one kind line", async () => {
    poolWorld();
    reader.readInviteReply.mockResolvedValue(NO);
    inv.answerAsPlayer.mockResolvedValue("declined");
    expect(await liamDm("no thanks")).toMatchObject({ handled: "guest-invite-no", outcome: "declined" });
    expect(inv.answerAsPlayer).toHaveBeenCalledWith(expect.objectContaining({ answer: "no" }));
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toBe("👍 No problem. Thanks again for playing with *Sutton Football Club*.");
  });

  it("'not now': the pool's question has no Not now, so nothing changes and the DM carries on", async () => {
    poolWorld();
    reader.readInviteReply.mockResolvedValue(LATER);
    expect(await liamDm("not now")).toBeNull();
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-reply:wa-liam" } });
  });

  it("an organiser's Invite to club is not read in words (its yes sends the link at once): the DM carries on", async () => {
    poolWorld({ inv: { origin: "organiser" } });
    reader.readInviteReply.mockResolvedValue(YES);
    expect(await liamDm("yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
    expect(JSON.stringify(db.clubInvitation.findMany.mock.calls[0][0].where)).not.toContain("organiser");
  });

  describe("a yes meant for an earlier live offer is never taken by the reminder (review of 40faf6e8, 1)", () => {
    it("a live pool offer (Mon 18:00) before the reminder (Tue 09:01): his plain 'Yes' is not read here, and the bench step is not made to stand aside", async () => {
      poolWorld();
      offers.hasLivePoolOffer.mockResolvedValue(true);
      expect(await liamDm("Yes")).toBeNull();
      expect(reader.readInviteReply).not.toHaveBeenCalled();
      expect(offers.hasLivePoolOffer).toHaveBeenCalledWith("liam", NOW_LIAM);
      expect(await dmAnswersInviteQuestion({ userId: "liam", phones: [PHONE], quote: null, now: NOW_LIAM, env: OFF })).toBe(false);
    });

    it("an open bench offer for him (the bench step's own claimant): not read, and the guard says no", async () => {
      poolWorld();
      expect(await liamDm("Yes", { benchOfferOpen: true })).toBeNull();
      expect(reader.readInviteReply).not.toHaveBeenCalled();
      expect(await dmAnswersInviteQuestion({ userId: "liam", phones: [PHONE], quote: null, now: NOW_LIAM, env: OFF, benchOfferOpen: true })).toBe(false);
    });

    it("a swipe-reply to the invitation question is his answer, whatever offer he holds", async () => {
      poolWorld();
      offers.hasLivePoolOffer.mockResolvedValue(true);
      reader.readInviteReply.mockResolvedValue(YES);
      inv.answerAsPlayer.mockResolvedValue("waiting-club");
      expect(await liamDm("Yes", { quote: { id: "wamid-l-rem", text: null, botJobId: null }, benchOfferOpen: true })).toMatchObject({ handled: "guest-invite-yes" });
      expect(await dmAnswersInviteQuestion({ userId: "liam", phones: [PHONE], quote: { id: "wamid-l-rem", text: null, botJobId: null }, now: NOW_LIAM, env: OFF, benchOfferOpen: true })).toBe(true);
    });

    it("the guest's own question is unchanged (its rules already keep a later offer's yes away)", async () => {
      guestWorld();
      offers.hasLivePoolOffer.mockResolvedValue(true);
      reader.readInviteReply.mockResolvedValue(YES);
      inv.answerAsPlayer.mockResolvedValue("waiting-club");
      expect(await guestDm("yes", { benchOfferOpen: true })).toMatchObject({ handled: "guest-invite-yes" });
      expect(offers.hasLivePoolOffer).not.toHaveBeenCalled();
    });
  });

  it("a bench or pool offer sent after the reminder keeps his plain yes for itself: not read", async () => {
    poolWorld({ newerBotDm: new Date("2026-12-10T12:00:00Z") });
    expect(await liamDm("Yes")).toBeNull();
    expect(reader.readInviteReply).not.toHaveBeenCalled();
    expect(await dmAnswersInviteQuestion({ userId: "liam", phones: [PHONE], quote: null, now: NOW_LIAM, env: OFF })).toBe(false);
  });

  it("a swipe-reply to the first question is read even after something newer", async () => {
    poolWorld({ newerPlatformDm: new Date("2026-12-10T12:00:00Z") });
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    expect(await liamDm("Yes", { quote: { id: "wamid-l-ask", text: null, botJobId: null } })).toMatchObject({ handled: "guest-invite-yes" });
    expect(reader.readInviteReply.mock.calls[0][1]).toMatchObject({ quoted: true, askedAt: askPj.sentAt });
  });

  it("a pool question and a guest question both open and a plain yes: he is asked which", async () => {
    db.clubInvitation.findMany.mockResolvedValue([poolInv, { ...poolInv, id: "inv-g", orgId: "o2", origin: "guest-after-game", org: { name: "Vets", language: "en" } }]);
    db.platformJob.findMany.mockResolvedValue([askPj, remindPj, { ...askPj, id: "pj-g", refId: "inv-g", sentAt: new Date("2026-12-10T08:00:00Z"), waMessageId: "wamid-g" }]);
    reader.readInviteReply.mockResolvedValue(YES);
    expect(await liamDm("Yes", { env: ON })).toMatchObject({ handled: "guest-invite-which" });
    expect(inv.answerAsPlayer).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toContain("more than one club");
  });

  it("a 'not now' to the pool's question while another is open: still nothing, never 'which one?'", async () => {
    db.clubInvitation.findMany.mockResolvedValue([poolInv, { ...poolInv, id: "inv-2", orgId: "o2", org: { name: "Vets", language: "en" } }]);
    db.platformJob.findMany.mockResolvedValue([askPj, remindPj, { ...askPj, id: "pj-2", refId: "inv-2", sentAt: new Date("2026-12-10T08:00:00Z"), waMessageId: "wamid-2" }]);
    reader.readInviteReply.mockResolvedValue(LATER);
    expect(await liamDm("not now")).toBeNull();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("no pool switch resolver passed: the call's own env is used", async () => {
    poolWorld();
    reader.readInviteReply.mockResolvedValue(YES);
    inv.answerAsPlayer.mockResolvedValue("waiting-club");
    await liamDm("Yes", { poolEnv: undefined });
    expect(inv.answerAsPlayer).toHaveBeenCalledWith(expect.objectContaining({ env: OFF }));
  });

  it("the bench-offer guard sees the pool's question too, guest flag off", async () => {
    poolWorld();
    expect(await dmAnswersInviteQuestion({ userId: "liam", phones: [PHONE], quote: null, now: NOW_LIAM, env: OFF })).toBe(true);
  });

  it("the organisers' DM copies are never read with the guest flow off (they are the guest flow's)", async () => {
    poolWorld();
    db.membership.findFirst.mockResolvedValue({ orgId: "sfc" });
    reader.readInviteReply.mockResolvedValue(NEITHER);
    await liamDm("hello");
    expect(db.botJob.findMany).not.toHaveBeenCalled();
  });
});
