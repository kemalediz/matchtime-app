/**
 * Bringing a guest who played into the club's group (Kemal, 8 Dec 2026),
 * with the database and the senders mocked:
 *
 *   the question     the morning after, once per club, to a guest who
 *                    played; skipped for a member, an opted-out guest,
 *                    anyone asked before, a club with no group; nothing
 *                    with the flag off
 *   his yes          the organisers are asked in Kemal's words, in HQ as a
 *                    question a YES answers, never with his number
 *   their yes        the link when MatchTime can get it; otherwise his
 *                    number to the organisers and "passed on" to him
 *   their no         nothing to him, ever (also when they never answer)
 *   the switch       a guest's invitation runs on GUEST_GROUP_INVITE_ENABLED,
 *                    not the pool's switches, in a club without the pool
 *   the join         a guest who joins the group (any route, with or
 *                    without an invitation) becomes a member; a waiting
 *                    invitation is closed with no message
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  organisation: { findUnique: vi.fn(), findMany: vi.fn() },
  clubInvitation: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn() },
  poolProfile: { findUnique: vi.fn() },
  membership: { findUnique: vi.fn(), findMany: vi.fn() },
  guestPlace: { findFirst: vi.fn() },
  platformJob: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  sentNotification: { create: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  match: { findUnique: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("../../db", () => ({ db }));
const notice = vi.hoisted(() => ({ sendAdminNotice: vi.fn() }));
vi.mock("../../admin-channel", () => notice);
const hqLog = vi.hoisted(() => ({ recordMatchTimeQuestion: vi.fn() }));
vi.mock("../../admin-group-log", () => hqLog);
const jobs = vi.hoisted(() => ({ queuePlatformDm: vi.fn(), queuePlatformInviteCode: vi.fn(), cancelQueuedPlatformDms: vi.fn() }));
vi.mock("../../platform-jobs", () => jobs);
const post = vi.hoisted(() => ({ botIsAdmin: false }));
vi.mock("../../group-postability-store", () => ({ readPostState: vi.fn(async () => ({ botIsAdmin: post.botIsAdmin })) }));
const keep = vi.hoisted(() => ({ keepGuestAsMember: vi.fn() }));
vi.mock("../../partner-guest", () => keep);
vi.mock("../links", () => ({ buildPoolInvitationsLink: vi.fn(async () => "https://mt.test/r/x") }));
const facts = vi.hoisted(() => ({ state: "requested" as string, games: [] as unknown[], people: [] as unknown[] }));
vi.mock("../guest-report-loader", () => ({ loadGuestFacts: vi.fn(async () => ({ games: facts.games, people: facts.people })) }));
vi.mock("../guest-report", async (orig) => ({
  ...(await orig<typeof import("../guest-report")>()),
  buildGuestPlayers: vi.fn(() => ({ cards: { u1: { invite: facts.state } } })),
}));

import { askGuestsToJoinGroups } from "../guest-group-invite";
import { adoptGuestWhoJoined, answerAsClub, answerAsPlayer, deliverInviteLink, sweepClubInvitations, takeBackLater } from "../club-invitation";

// Tue 8 Dec 2026, 20:00 London; asked Wed 9 Dec from 10:00.
const KICKOFF = new Date("2026-12-08T20:00:00Z");
const MORNING = new Date("2026-12-09T10:05:00Z");
const ON = { GUEST_GROUP_INVITE_ENABLED: "1", GROUP_INVITE_CODE_JOBS: "1", MT_POOL_OPEN: "0" };
const OFF = { GUEST_GROUP_INVITE_ENABLED: "0", GROUP_INVITE_CODE_JOBS: "1", MT_POOL_OPEN: "1" };
const GUEST = {
  id: "inv1",
  orgId: "o1",
  userId: "u1",
  matchId: "m1",
  status: "open",
  origin: "guest-after-game",
  clubYesAt: null,
  playerYesAt: null,
  declinedBy: null,
  closedAt: null,
  linkSentAt: null,
  handedOverAt: null,
  createdAt: MORNING,
};

const playedGame = { userId: "u1", orgId: "o1", match: { matchId: "m1", kickoff: KICKOFF, durationMins: 60, status: "COMPLETED" }, attendance: "CONFIRMED", recorded: null };

function orgRow(over: Record<string, unknown> = {}) {
  return {
    id: "o1",
    name: "Tuesday FC",
    language: "en",
    whatsappGroupId: "g@g.us",
    whatsappBotEnabled: true,
    groupInviteLink: null,
    featurePlayerPool: false,
    approvalStatus: "approved",
    dormantAt: null,
    billingStatus: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  post.botIsAdmin = false;
  facts.state = "requested";
  facts.games = [playedGame];
  facts.people = [{ userId: "u1", name: "Sidney Brown", member: false, pool: "none", poolSports: [], invitation: "none" }];
  db.match.findMany.mockResolvedValue([{ id: "m1", date: KICKOFF, status: "COMPLETED", activity: { orgId: "o1", matchDurationMins: 60 } }]);
  db.match.findUnique.mockResolvedValue({ date: KICKOFF });
  db.membership.findMany.mockResolvedValue([{ userId: "u1", orgId: "o1", guestMatchId: "m1", guestFromOrgId: "home1", subMatchInviteDm: true }]);
  db.membership.findUnique.mockResolvedValue({ guestFromOrgId: "home1", leftAt: null, guestMatchId: "m1", guestVia: "partner" });
  db.clubInvitation.findMany.mockResolvedValue([]);
  db.clubInvitation.create.mockResolvedValue({ id: "inv9" });
  db.clubInvitation.updateMany.mockResolvedValue({ count: 1 });
  db.organisation.findMany.mockResolvedValue([orgRow()]);
  db.organisation.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === "home1" ? { name: "Monday night vets", language: "en" } : orgRow(),
  );
  db.user.findUnique.mockResolvedValue({ phoneNumber: "+447700900123", name: "Sidney Brown" });
  db.poolProfile.findUnique.mockResolvedValue(null);
  db.guestPlace.findFirst.mockResolvedValue(null);
  db.sentNotification.create.mockResolvedValue({});
  db.sentNotification.findMany.mockResolvedValue([]);
  db.sentNotification.findUnique.mockResolvedValue(null);
  db.sentNotification.deleteMany.mockResolvedValue({ count: 1 });
  db.platformJob.findFirst.mockResolvedValue(null);
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  notice.sendAdminNotice.mockResolvedValue({ channel: "dm", queued: 1 });
  jobs.queuePlatformInviteCode.mockResolvedValue({ id: "job1" });
});

describe("the question to the guest, the morning after", () => {
  it("asks a partner guest who played, once, in one transaction with its DM", async () => {
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(1);
    expect(db.clubInvitation.create).toHaveBeenCalledWith({
      data: { orgId: "o1", userId: "u1", matchId: "m1", origin: "guest-after-game", createdAt: MORNING },
      select: { id: true },
    });
    expect(jobs.queuePlatformDm).toHaveBeenCalledTimes(1);
    const dm = jobs.queuePlatformDm.mock.calls[0][0];
    expect(dm).toMatchObject({ phone: "+447700900123", purpose: "club-invite-ask", refId: "inv9", sendAfter: null });
    expect(dm.text).toBe(
      "⚽ Thanks for playing with *Tuesday FC* on Tue 8 Dec, hope you enjoyed it. Would you like to join their WhatsApp group to hear about future games? Just reply yes or no, or answer here: https://mt.test/r/x",
    );
  });

  it("in his home club's language (a Turkish club's player)", async () => {
    db.organisation.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === "home1" ? { name: "Pazartesi", language: "tr" } : orgRow(),
    );
    await askGuestsToJoinGroups(MORNING, ON);
    expect(jobs.queuePlatformDm.mock.calls[0][0].text).toMatch(/^⚽ .* günü \*Tuesday FC\* ile oynadığın için teşekkürler/);
  });

  it("nothing with the flag off: not even a read", async () => {
    expect(await askGuestsToJoinGroups(MORNING, OFF)).toBe(0);
    expect(db.match.findMany).not.toHaveBeenCalled();
  });

  it("nothing before 10:00 the morning after (the evening of the game, overnight)", async () => {
    expect(await askGuestsToJoinGroups(new Date("2026-12-09T08:00:00Z"), ON)).toBe(0);
    expect(db.membership.findMany).not.toHaveBeenCalled();
  });

  it("never asks again for that club, whatever he answered before", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ orgId: "o1", userId: "u1", status: "declined", origin: "guest-after-game", matchId: "m0" }]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });

  it("not now, then a later game: asked again (Kemal, 8 Dec)", async () => {
    const earlier = { id: "inv0", orgId: "o1", userId: "u1", status: "declined", origin: "guest-after-game", matchId: "m0", declinedBy: "player", closedAt: new Date("2026-12-02T11:00:00Z") };
    db.clubInvitation.findMany.mockResolvedValue([earlier]);
    db.sentNotification.findMany.mockImplementation(async ({ where }: { where: { key: { in: string[] } } }) =>
      where.key.in.includes("guest-invite-later:inv0") ? [{ key: "guest-invite-later:inv0" }] : [],
    );
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(1);
    expect(db.sentNotification.findMany).toHaveBeenCalledWith({ where: { key: { in: ["guest-invite-later:inv0"] } }, select: { key: true } });
  });

  it("a firm no (no marker) stays never-again, and a not now said after this game does not reopen it", async () => {
    db.clubInvitation.findMany.mockResolvedValue([
      { id: "inv0", orgId: "o1", userId: "u1", status: "declined", origin: "guest-after-game", matchId: "m0", declinedBy: "player", closedAt: new Date("2026-12-02T11:00:00Z") },
    ]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    db.clubInvitation.findMany.mockResolvedValue([
      { id: "inv0", orgId: "o1", userId: "u1", status: "declined", origin: "guest-after-game", matchId: "m0", declinedBy: "player", closedAt: new Date("2026-12-08T21:00:00Z") },
    ]);
    db.sentNotification.findMany.mockResolvedValue([{ key: "guest-invite-later:inv0" }]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });

  it("three asks at most: after three not nows, never again", async () => {
    const said = (id: string, day: string) => ({ id, orgId: "o1", userId: "u1", status: "declined", origin: "guest-after-game", matchId: `m-${id}`, declinedBy: "player", closedAt: new Date(`2026-${day}T11:00:00Z`) });
    db.clubInvitation.findMany.mockResolvedValue([said("a", "11-18"), said("b", "11-25"), said("c", "12-02")]);
    db.sentNotification.findMany.mockImplementation(async ({ where }: { where: { key: { in: string[] } } }) =>
      where.key.in.filter((k) => k.startsWith("guest-invite-later:")).map((key) => ({ key })),
    );
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    db.clubInvitation.findMany.mockResolvedValue([said("a", "11-18"), said("b", "11-25")]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(1);
  });

  it("skips a guest in the club's group already", async () => {
    facts.people = [{ userId: "u1", name: "Sidney Brown", member: true, inGroup: true, pool: "none", poolSports: [], invitation: "none" }];
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
  });

  it("asks a member who was never seen in the club's group (the gate is the group, not membership; Kemal 8 Dec 2026)", async () => {
    facts.people = [{ userId: "u1", name: "Sidney Brown", member: true, inGroup: false, pool: "none", poolSports: [], invitation: "none" }];
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(1);
  });

  it("asks a guest whose recorded place is still booked the morning after (the no-show window not closed yet)", async () => {
    facts.games = [{ ...playedGame, recorded: "booked", settled: false }];
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(1);
    facts.games = [{ ...playedGame, recorded: "no-show", settled: false }];
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
  });

  it("skips a guest who opted out of match DMs, on his guest row or his home club's", async () => {
    db.membership.findMany.mockResolvedValueOnce([{ userId: "u1", orgId: "o1", guestMatchId: "m1", guestFromOrgId: "home1", subMatchInviteDm: false }]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    db.membership.findMany
      .mockResolvedValueOnce([{ userId: "u1", orgId: "o1", guestMatchId: "m1", guestFromOrgId: "home1", subMatchInviteDm: true }])
      .mockResolvedValueOnce([{ userId: "u1", orgId: "home1", subMatchInviteDm: false }]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });

  it("skips a guest who did not play (on the bench, never called up)", async () => {
    facts.games = [{ ...playedGame, attendance: "BENCH" }];
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
  });

  it("skips a club with no WhatsApp group, or a muted one", async () => {
    db.organisation.findMany.mockResolvedValueOnce([orgRow({ whatsappGroupId: null })]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    db.organisation.findMany.mockResolvedValueOnce([orgRow({ whatsappBotEnabled: false })]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
  });

  it("two pollers at once: the unique open index stops the second, quietly", async () => {
    db.$transaction.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
  });
});

describe("his yes: the organisers are asked", () => {
  it("in HQ: Kemal's words, a YES there answers it, logged as MatchTime's question; never his number", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(GUEST);
    notice.sendAdminNotice.mockImplementation(async (req: { text: (l: string, a: string) => string }) => ({
      channel: "admin-group",
      queued: 1,
      groupText: req.text("https://mt.test/admin/guests?tab=history", "group"),
    }));
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: MORNING, env: ON })).toBe("waiting-club");
    const req = notice.sendAdminNotice.mock.calls[0][0];
    const inHq = req.text("https://mt.test/admin/guests?tab=history", "group");
    expect(inHq).toBe(
      "🙋 Sidney B (guest from Monday night vets) played on Tue 8 Dec and would like to join the group. Shall I send them an invite? Say *@Match Time YES* here, or tap Send the invite link on their card: https://mt.test/admin/guests?tab=history",
    );
    expect(inHq).not.toContain("7700");
    // Logged when the post is claimed (it may be held overnight or muted),
    // never at queue time (review of 2c0fab5a, 1).
    expect(req.hqAskRef).toBe("join-request:inv1");
    expect(hqLog.recordMatchTimeQuestion).not.toHaveBeenCalled();
  });

  it("by DM: a reply in words or the card's button, each DM copy tagged with the invitation, nothing logged", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(GUEST);
    await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: MORNING, env: ON });
    const req = notice.sendAdminNotice.mock.calls[0][0];
    expect(req.text("https://mt.test/a", "dm")).toMatch(/Just reply yes or no, or tap Send the invite link on their card: https:\/\/mt\.test\/a$/);
    // A reply in words finds its invitation by the message (typed reply, Kemal 8 Dec).
    expect(req.aboutKey).toBe("guest-join:inv1");
    expect(hqLog.recordMatchTimeQuestion).not.toHaveBeenCalled();
  });

  it("his no: closed, nobody told", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(GUEST);
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "no", now: MORNING, env: ON })).toBe("declined");
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("his not now: closed like a no, marked in the same transaction, nobody told (Kemal, 8 Dec)", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(GUEST);
    db.clubInvitation.findMany.mockResolvedValue([{ ...GUEST, status: "declined", declinedBy: "player", closedAt: MORNING }]);
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "later", now: MORNING, env: ON })).toBe("later");
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", status: "open", clubYesAt: null, playerYesAt: null },
      data: { status: "declined", declinedBy: "player", closedAt: MORNING },
    });
    expect(db.sentNotification.create).toHaveBeenCalledWith({ data: { key: "guest-invite-later:inv1", kind: "guest-invite-later", targetUser: "u1" } });
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("his not now on the third ask is the last: never asked again", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(GUEST);
    const closed = (id: string) => ({ ...GUEST, id, matchId: `m-${id}`, status: "declined", declinedBy: "player", closedAt: MORNING });
    db.clubInvitation.findMany.mockResolvedValue([closed("a"), closed("b"), closed("inv1")]);
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "later", now: MORNING, env: ON })).toBe("later-last");
  });

  it("a race lost: no marker, closed", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(GUEST);
    db.clubInvitation.updateMany.mockResolvedValue({ count: 0 });
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "later", now: MORNING, env: ON })).toBe("closed");
    expect(db.sentNotification.create).not.toHaveBeenCalled();
  });

  it("not now on a pool question (not a guest's) is a plain no", async () => {
    db.clubInvitation.findUnique.mockResolvedValue({ ...GUEST, origin: "after-game" });
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "later", now: MORNING, env: { ...ON, MT_POOL_OPEN: "1" } })).toBe("declined");
    expect(db.sentNotification.create).not.toHaveBeenCalled();
  });

  it("with the flag off his answer is not taken", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(GUEST);
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: MORNING, env: OFF })).toBe("closed");
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });
});

describe("the organisers' yes, in a club without the pool", () => {
  const WAITING = { ...GUEST, playerYesAt: MORNING };

  it("is taken on the guest flag (the pool off), and with no link source hands him over: number to the organisers, a line to him", async () => {
    db.clubInvitation.findFirst.mockResolvedValue(WAITING);
    db.clubInvitation.findUnique.mockResolvedValue({ ...WAITING, status: "accepted", clubYesAt: MORNING });
    const r = await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: MORNING, env: ON });
    expect(r.ok).toBe(true);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", status: "open", clubYesAt: null, playerYesAt: MORNING },
      data: { clubYesAt: MORNING, clubYesById: "org1", status: "accepted", closedAt: MORNING },
    });
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", status: "accepted", linkSentAt: null, handedOverAt: null },
      data: { handedOverAt: MORNING },
    });
    const handOver = notice.sendAdminNotice.mock.calls[0][0].text("", "group");
    expect(handOver).toBe(
      "✅ Sidney B would like to join and you said yes, but I can't get the group's invite link myself. Please add them to the WhatsApp group: Sidney B, +447700900123. If you make MatchTime an admin of the group, I can send the link myself next time.",
    );
    expect(jobs.queuePlatformDm).toHaveBeenCalledWith({
      phone: "+447700900123",
      purpose: "club-invite-passed",
      refId: "inv1",
      text: "👍 Good news: *Tuesday FC* would like to have you in their group. I've passed your number to their organisers, who will add you.",
      sendAfter: null,
    });
  });

  it("an organiser's late-night yes: his line to the guest waits for the club's morning", async () => {
    const late = new Date("2026-12-09T23:30:00Z");
    db.clubInvitation.findUnique.mockResolvedValue({ ...WAITING, status: "accepted", clubYesAt: late });
    expect(await deliverInviteLink("inv1", late, ON)).toBe("no-link");
    expect(jobs.queuePlatformDm.mock.calls[0][0].sendAfter).toEqual(new Date("2026-12-10T09:00:00Z"));
  });

  it("MatchTime is an admin of the group: the Pi reads the invite code, no number shared", async () => {
    post.botIsAdmin = true;
    db.clubInvitation.findUnique.mockResolvedValue({ ...WAITING, status: "accepted", clubYesAt: MORNING });
    expect(await deliverInviteLink("inv1", MORNING, ON)).toBe("asked-pi");
    expect(jobs.queuePlatformInviteCode).toHaveBeenCalledWith({ groupId: "g@g.us", refId: "inv1" });
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
  });

  it("a pasted link goes to him as the pool's link DM", async () => {
    db.organisation.findUnique.mockResolvedValue(orgRow({ groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl" }));
    db.clubInvitation.findUnique.mockResolvedValue({ ...WAITING, status: "accepted", clubYesAt: MORNING });
    expect(await deliverInviteLink("inv1", MORNING, ON)).toBe("queued");
    expect(jobs.queuePlatformDm.mock.calls[0][0]).toMatchObject({ purpose: "club-invite-link", text: expect.stringContaining("https://chat.whatsapp.com/AbCdEfGhIjKl") });
  });

  it("once handed over (or once he is in the group), no link follows later", async () => {
    post.botIsAdmin = true;
    db.clubInvitation.findUnique.mockResolvedValue({ ...WAITING, status: "accepted", clubYesAt: MORNING, handedOverAt: MORNING });
    expect(await deliverInviteLink("inv1", MORNING, ON)).toBe("nothing");
    db.clubInvitation.findUnique.mockResolvedValue({ ...WAITING, status: "accepted", clubYesAt: MORNING });
    db.membership.findUnique.mockResolvedValue({ leftAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: MORNING });
    expect(await deliverInviteLink("inv1", MORNING, ON)).toBe("nothing");
    expect(jobs.queuePlatformInviteCode).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("with the guest flag off the link is held, whatever the pool's switch", async () => {
    db.clubInvitation.findUnique.mockResolvedValue({ ...WAITING, status: "accepted", clubYesAt: MORNING });
    expect(await deliverInviteLink("inv1", MORNING, OFF)).toBe("held");
    expect(answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: MORNING, env: OFF })).resolves.toEqual({ ok: false, reason: "not-allowed" });
  });
});

describe("the organisers' no: nothing hurtful, nothing at all to him", () => {
  it("Not now: closed, no DM to the guest", async () => {
    db.clubInvitation.findFirst.mockResolvedValue({ ...GUEST, playerYesAt: MORNING });
    const r = await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "no", now: MORNING, env: ON });
    expect(r.ok).toBe(true);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("never answered: withdrawn after a week, no DM to the guest", async () => {
    const weekLater = new Date(MORNING.getTime() + 8 * 86_400_000);
    db.clubInvitation.findMany.mockResolvedValue([{ ...GUEST, playerYesAt: MORNING }]);
    db.platformJob.findMany.mockResolvedValue([]);
    const out = await sweepClubInvitations(weekLater, OFF);
    expect(out.expired).toBe(1);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("he joins the group", () => {
  const NOW = new Date("2026-12-08T18:29:25Z");

  // Sidney (Sutton FC, 8 Dec 2026): a partner guest the organiser added to
  // the group by hand. No invitation at all, so the old adopter (which
  // needed an accepted one) left his guest row as it was.
  it("RED on main: a guest with NO invitation is made an ordinary member", async () => {
    db.clubInvitation.findMany.mockResolvedValue([]);
    keep.keepGuestAsMember.mockResolvedValue(true);
    expect(await adoptGuestWhoJoined("o1", "u1", NOW)).toBe(true);
    expect(keep.keepGuestAsMember).toHaveBeenCalledWith("o1", "u1");
    expect(jobs.cancelQueuedPlatformDms).not.toHaveBeenCalled();
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });

  const PURPOSES = ["club-invite-ask", "club-invite-reminder", "club-invite-link", "club-invite-closed", "club-invite-reply"];
  const QUERY = {
    where: { orgId: "o1", userId: "u1", OR: [{ status: "open" }, { status: "accepted", handedOverAt: null }] },
    select: { id: true, status: true },
  };

  it("an accepted invitation whose link reached him (the invite link route): a member, the invitation kept as the record", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ id: "inv2", status: "accepted" }]);
    db.platformJob.findMany.mockResolvedValue([{ refId: "inv2" }]);
    keep.keepGuestAsMember.mockResolvedValue(true);
    expect(await adoptGuestWhoJoined("o1", "u1", NOW)).toBe(true);
    expect(db.platformJob.findMany).toHaveBeenCalledWith({
      where: { purpose: "club-invite-link", refId: { in: ["inv2"] }, status: { in: ["claimed", "sent", "unconfirmed"] } },
      select: { refId: true },
    });
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("an open invitation is closed silently, its waiting DMs (the reply too) cancelled", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ id: "inv1", status: "open" }]);
    keep.keepGuestAsMember.mockResolvedValue(true);
    await adoptGuestWhoJoined("o1", "u1", NOW);
    expect(db.clubInvitation.findMany).toHaveBeenCalledWith(QUERY);
    expect(jobs.cancelQueuedPlatformDms).toHaveBeenCalledWith(expect.objectContaining({ purposes: PURPOSES, refIds: ["inv1"], now: NOW }));
    expect(db.platformJob.findMany).not.toHaveBeenCalled();
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["inv1"] }, status: "open" }, data: { status: "withdrawn", closedAt: NOW } });
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
  });

  it("an approved invitation with no link yet is closed, so no link follows him into the group", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ id: "inv2", status: "accepted" }]);
    db.platformJob.findMany.mockResolvedValue([]);
    keep.keepGuestAsMember.mockResolvedValue(true);
    await adoptGuestWhoJoined("o1", "u1", NOW);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["inv2"] }, status: "accepted", handedOverAt: null },
      data: { status: "withdrawn" },
    });
  });

  it("a link DM still queued (not handed to the Pi) is cancelled and the invitation closed", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ id: "inv3", status: "accepted" }]);
    // After the cancel, nothing of it is on its way.
    db.platformJob.findMany.mockResolvedValue([]);
    keep.keepGuestAsMember.mockResolvedValue(true);
    await adoptGuestWhoJoined("o1", "u1", NOW);
    expect(jobs.cancelQueuedPlatformDms).toHaveBeenCalledWith(expect.objectContaining({ purposes: PURPOSES, refIds: ["inv3"] }));
    // Cancelled before reading what is on its way, so the read sees the cancel.
    expect(jobs.cancelQueuedPlatformDms.mock.invocationCallOrder[0]).toBeLessThan(db.platformJob.findMany.mock.invocationCallOrder[0]);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["inv3"] }, status: "accepted", handedOverAt: null },
      data: { status: "withdrawn" },
    });
  });

  it("someone who is not a guest: nothing to adopt, but a waiting invitation is still closed", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ id: "inv1", status: "open" }]);
    keep.keepGuestAsMember.mockResolvedValue(false);
    expect(await adoptGuestWhoJoined("o1", "u1", NOW)).toBe(false);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledTimes(1);
  });

  it("closing the invitations failing never undoes the adoption", async () => {
    db.clubInvitation.findMany.mockRejectedValue(new Error("db down"));
    keep.keepGuestAsMember.mockResolvedValue(true);
    expect(await adoptGuestWhoJoined("o1", "u1", NOW)).toBe(true);
  });
});

// ── Review of 2c0fab5a ─────────────────────────────────────────────────

describe("review 3: dormant or not-served clubs are never asked for", () => {
  it("skips a dormant club", async () => {
    db.organisation.findMany.mockResolvedValueOnce([orgRow({ dormantAt: new Date("2026-11-01T00:00:00Z") })]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });
  it("skips a club MatchTime does not serve (not approved, suspended)", async () => {
    db.organisation.findMany.mockResolvedValueOnce([orgRow({ approvalStatus: "pending" })]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    db.organisation.findMany.mockResolvedValueOnce([orgRow({ approvalStatus: "suspended" })]);
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });
});

describe("review 8: one ask per person per club", () => {
  it("a partner guest who already got the partner pool invite is not asked this too", async () => {
    db.sentNotification.findMany.mockImplementation(async ({ where }: { where: { key: { in: string[] } } }) =>
      where.key.in.includes("pool-partner-invite:u1") ? [{ key: "pool-partner-invite:u1", matchId: null }] : [],
    );
    expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });
  it("any open or past invitation from this club blocks it, the pool's own included", async () => {
    for (const row of [
      { status: "open", origin: "after-game", matchId: "m1" },
      { status: "accepted", origin: "organiser", matchId: null },
      { status: "withdrawn", origin: "after-game", matchId: "m0" },
    ]) {
      db.clubInvitation.findMany.mockResolvedValueOnce([{ orgId: "o1", userId: "u1", ...row }]);
      expect(await askGuestsToJoinGroups(MORNING, ON)).toBe(0);
    }
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });
});

/** One invitation row the mocked reads and compare-and-sets share. */
function stateful(row: Record<string, unknown>) {
  const cur: Record<string, unknown> = { ...row };
  db.clubInvitation.findUnique.mockImplementation(async () => ({ ...cur }));
  db.clubInvitation.findFirst.mockImplementation(async () => (cur.status === "open" ? { ...cur } : null));
  db.clubInvitation.updateMany.mockImplementation(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
    for (const [k, v] of Object.entries(where)) {
      if (k === "id") continue;
      const c = cur[k];
      const same = v instanceof Date ? c instanceof Date && c.getTime() === v.getTime() : c === v;
      if (!same) return { count: 0 };
    }
    Object.assign(cur, data);
    return { count: 1 };
  });
  return cur;
}

describe("review 9: both agree, whichever says yes first", () => {
  it("the club says yes first: no link and no hand-over until he says yes", async () => {
    const row = stateful(GUEST);
    facts.state = "available";
    const r = await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: MORNING, env: ON });
    expect(r.ok).toBe(true);
    expect(row).toMatchObject({ status: "open", clubYesAt: MORNING, playerYesAt: null, handedOverAt: null });
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(jobs.queuePlatformInviteCode).not.toHaveBeenCalled();

    // Then his yes: now, and only now, the hand-over.
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: MORNING, env: ON })).toBe("passed-on");
    expect(row).toMatchObject({ status: "accepted", handedOverAt: MORNING });
    expect(notice.sendAdminNotice).toHaveBeenCalledTimes(1);
    expect(jobs.queuePlatformDm).toHaveBeenCalledWith(expect.objectContaining({ purpose: "club-invite-passed" }));
  });

  it("a hand-over never fires on an invitation that is not accepted", async () => {
    for (const status of ["open", "declined", "withdrawn"]) {
      db.clubInvitation.findUnique.mockResolvedValue({ ...GUEST, status, clubYesAt: MORNING });
      expect(await deliverInviteLink("inv1", MORNING, ON)).toBe("nothing");
    }
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("the hand-over's own claim requires accepted (a stale caller loses it and sends nothing)", async () => {
    db.clubInvitation.findUnique.mockResolvedValue({ ...GUEST, status: "accepted", clubYesAt: MORNING, playerYesAt: MORNING });
    db.clubInvitation.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await deliverInviteLink("inv1", MORNING, ON)).toBe("no-link");
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("review 7: the hand-over only when the notice really goes out", () => {
  const ACCEPTED = { ...GUEST, status: "accepted", clubYesAt: MORNING, playerYesAt: MORNING };

  it("no admin channel: the claim is taken back and he is told nothing", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(ACCEPTED);
    notice.sendAdminNotice.mockResolvedValueOnce({ channel: "none", queued: 0 });
    await deliverInviteLink("inv1", MORNING, ON);
    expect(db.clubInvitation.updateMany).toHaveBeenLastCalledWith({ where: { id: "inv1", handedOverAt: MORNING }, data: { handedOverAt: null } });
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("the notice fails: taken back, nothing to him", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(ACCEPTED);
    notice.sendAdminNotice.mockRejectedValueOnce(new Error("db down"));
    await deliverInviteLink("inv1", MORNING, ON).catch(() => undefined);
    expect(db.clubInvitation.updateMany).toHaveBeenLastCalledWith({ where: { id: "inv1", handedOverAt: MORNING }, data: { handedOverAt: null } });
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("consent withdrawn (a pool guest who deleted his profile): no number goes anywhere", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(ACCEPTED);
    db.poolProfile.findUnique.mockResolvedValue(null);
    db.guestPlace.findFirst.mockResolvedValue({ id: "gp1" });
    await deliverInviteLink("inv1", MORNING, ON);
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("review 4: after a hand-over nothing promises a link", () => {
  it("his tap: 'passed on', not 'the link is on its way'", async () => {
    stateful({ ...GUEST, clubYesAt: MORNING });
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: MORNING, env: ON })).toBe("passed-on");
  });

  it("his tap with the link sent by MatchTime is still 'link-sent'", async () => {
    stateful({ ...GUEST, clubYesAt: MORNING });
    db.organisation.findUnique.mockResolvedValue(orgRow({ groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl" }));
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: MORNING, env: ON })).toBe("link-sent");
  });

  it("no admin channel to hand over to: he is not told 'passed on' either", async () => {
    stateful({ ...GUEST, clubYesAt: MORNING });
    notice.sendAdminNotice.mockResolvedValue({ channel: "none", queued: 0 });
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: MORNING, env: ON })).toBe("waiting-club");
  });

  it("the organisers' tap: the card's state after it is handed-over", async () => {
    const row = stateful({ ...GUEST, playerYesAt: MORNING });
    const r = await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: MORNING, env: ON });
    expect(row.handedOverAt).toEqual(MORNING);
    // The card's state is read back from the database after the tap.
    expect(r.ok).toBe(true);
  });
});

describe("review 2: handed-over invitations leave the retry", () => {
  it("the guest retry skips handed-over rows, and the pool's retry is its own query, never crowded out", async () => {
    db.clubInvitation.findMany.mockResolvedValue([]);
    db.platformJob.findMany.mockResolvedValue([]);
    await sweepClubInvitations(MORNING, { ...ON, MT_POOL_OPEN: "1", MT_POOL_OFFERS_ENABLED: "1" });
    const queries = db.clubInvitation.findMany.mock.calls.map((c) => c[0].where).filter((w) => w.status === "accepted");
    expect(queries).toContainEqual({ status: "accepted", linkSentAt: null, origin: "guest-after-game", handedOverAt: null });
    expect(queries.some((w) => w.org?.featurePlayerPool === true && w.NOT?.origin === "guest-after-game" && !("handedOverAt" in w))).toBe(true);
  });
});

describe("taking back a not now within 24 hours (Kemal, 8 Dec 2026)", () => {
  const SAID = new Date("2026-12-09T10:30:00Z");
  const LATER_ROW = { ...GUEST, status: "declined", declinedBy: "player", closedAt: SAID };
  const SOON = new Date(SAID.getTime() + 3 * 3600_000);
  const TOO_LATE = new Date(SAID.getTime() + 25 * 3600_000);

  it("his no: the not now marker is removed, so he is never asked again; nobody told", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "no", now: SOON, env: ON })).toBe("declined");
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-later:inv1" } });
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("his no when the marker is already gone (taken back a moment ago): closed", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    db.sentNotification.deleteMany.mockResolvedValue({ count: 0 });
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "no", now: SOON, env: ON })).toBe("closed");
  });

  it("his yes: reopened and his yes stored in ONE transaction with the marker removed; the organisers are asked as in the normal yes", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: ON })).toBe("waiting-club");
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: "guest-invite-later:inv1" } });
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", status: "declined", declinedBy: "player", closedAt: SAID, clubYesAt: null, playerYesAt: null },
      data: { status: "open", declinedBy: null, closedAt: null, clubYesAt: null, clubYesById: null, playerYesAt: SOON },
    });
    // Both agree: only HIS yes; the organisers' question goes, no link.
    expect(notice.sendAdminNotice).toHaveBeenCalledTimes(1);
    expect(notice.sendAdminNotice.mock.calls[0][0].aboutKey).toBe("guest-join:inv1");
    expect(jobs.queuePlatformInviteCode).not.toHaveBeenCalled();
  });

  it("his yes after a club yes given BEFORE his not now: the club's decision is cleared, the organisers asked afresh, no link", async () => {
    const clubSaid = new Date("2026-12-09T10:10:00Z");
    db.clubInvitation.findUnique.mockResolvedValue({ ...LATER_ROW, clubYesAt: clubSaid });
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: ON })).toBe("waiting-club");
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", status: "declined", declinedBy: "player", closedAt: SAID, clubYesAt: clubSaid, playerYesAt: null },
      data: { status: "open", declinedBy: null, closedAt: null, clubYesAt: null, clubYesById: null, playerYesAt: SOON },
    });
    expect(notice.sendAdminNotice).toHaveBeenCalledTimes(1);
    expect(jobs.queuePlatformInviteCode).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("his yes when the marker is gone: rolled back, closed, nobody asked", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    db.sentNotification.deleteMany.mockResolvedValue({ count: 0 });
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: ON })).toBe("closed");
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
  });

  it("his yes when the row changed meanwhile: the transaction is rolled back (the marker comes back), closed", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    db.clubInvitation.updateMany.mockResolvedValue({ count: 0 });
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: ON })).toBe("closed");
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
  });

  it("his yes while a newer question of the club is open (the one open per club index): closed", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    db.$transaction.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: ON })).toBe("closed");
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
  });

  it("his yes when he is in the club's group already: member, nothing written", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    db.membership.findUnique.mockResolvedValue({ leftAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: SOON });
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: ON })).toBe("member");
    expect(db.sentNotification.deleteMany).not.toHaveBeenCalled();
  });

  it("after 24 hours, a firm no, a club's no, not his, or the flag off: nothing changes", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(LATER_ROW);
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "no", now: TOO_LATE, env: ON })).toBe("closed");
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: OFF })).toBe("closed");
    expect(await takeBackLater({ invitationId: "inv1", userId: "u2", answer: "join", now: SOON, env: ON })).toBe("not-yours");
    db.clubInvitation.findUnique.mockResolvedValue({ ...LATER_ROW, declinedBy: "club" });
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "join", now: SOON, env: ON })).toBe("closed");
    db.clubInvitation.findUnique.mockResolvedValue({ ...LATER_ROW, status: "open", declinedBy: null, closedAt: null });
    expect(await takeBackLater({ invitationId: "inv1", userId: "u1", answer: "no", now: SOON, env: ON })).toBe("closed");
    expect(db.sentNotification.deleteMany).not.toHaveBeenCalled();
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });
});
