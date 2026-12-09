/**
 * The joining flow's I/O decisions (pool L8, review of #406), with the
 * database and the senders mocked. The scenarios in e2e/sim/pool/invites-*
 * play the same paths for real.
 *
 *   L1  MatchTime is admin but the invite-code job cannot even be queued:
 *       the organisers hear "paste the link", never "make MatchTime admin".
 *   L2  an organiser's tap racing the after-game question (the unique open
 *       index): the tap is stored as the club's yes on the open one.
 *   L6  Join from someone who is already a member: refused.
 *   M3  a stopped or deleted profile: no link DM, no closing DM.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  organisation: { findUnique: vi.fn() },
  clubInvitation: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  poolProfile: { findUnique: vi.fn() },
  poolBlock: { findMany: vi.fn() },
  membership: { findUnique: vi.fn(), findMany: vi.fn() },
  guestPlace: { findFirst: vi.fn(), findMany: vi.fn() },
  platformJob: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  sentNotification: { create: vi.fn() },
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
vi.mock("../../group-postability-store", () => ({ readPostState: vi.fn(async () => ({ botIsAdmin: true })) }));
vi.mock("../../partner-guest", () => ({ keepGuestAsMember: vi.fn() }));
vi.mock("../links", () => ({ buildPoolInvitationsLink: vi.fn(async () => "https://mt.test/r/x") }));
const facts = vi.hoisted(() => ({ state: "available" as string }));
const loaded = vi.hoisted(() => ({ games: [] as unknown[], people: [] as unknown[] }));
vi.mock("../guest-report-loader", () => ({ loadGuestFacts: vi.fn(async () => ({ games: loaded.games, people: loaded.people })) }));
vi.mock("../guest-report", async (orig) => ({
  ...(await orig<typeof import("../guest-report")>()),
  buildGuestPlayers: vi.fn(() => ({ cards: { u1: { invite: facts.state } } })),
}));

import { answerAsClub, answerAsPlayer, cancelQueuedReminders, deliverInviteLink, onInviteCodeReported, sweepClubInvitations } from "../club-invitation";
import { loadGuestFacts } from "../guest-report-loader";

const NOW = new Date("2026-10-27T12:00:00Z");
/** The platform switch on, as a request resolves it (2026-10-28). */
const ENV = { GROUP_INVITE_CODE_JOBS: "1", MT_POOL_OPEN: "1" };
/** The platform switch OFF (or never resolved): invitations HOLD. */
const OFF = { GROUP_INVITE_CODE_JOBS: "1", MT_POOL_OPEN: "0" };
const OPEN = { id: "inv1", orgId: "o1", userId: "u1", matchId: null, status: "open", origin: "after-game", clubYesAt: null, playerYesAt: null, declinedBy: null, closedAt: null, linkSentAt: null, createdAt: NOW };

beforeEach(() => {
  vi.clearAllMocks();
  facts.state = "available";
  loaded.games = [];
  loaded.people = [];
  db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: "g@g.us", groupInviteLink: null, featurePlayerPool: true });
  db.user.findUnique.mockResolvedValue({ phoneNumber: "+447700900123", name: "Sam Kerr" });
  db.poolProfile.findUnique.mockResolvedValue({ language: "en", status: "active" });
  db.membership.findUnique.mockResolvedValue(null);
  db.guestPlace.findFirst.mockResolvedValue(null);
  db.sentNotification.create.mockResolvedValue({});
  db.clubInvitation.updateMany.mockResolvedValue({ count: 1 });
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
});

describe("L1: the Pi job cannot be queued although MatchTime is admin", () => {
  it("tells the organisers to paste the link, not to make MatchTime an admin", async () => {
    db.clubInvitation.findUnique.mockResolvedValue({ ...OPEN, status: "accepted" });
    jobs.queuePlatformInviteCode.mockResolvedValue({ refused: "not-a-club-group" });
    expect(await deliverInviteLink("inv1", NOW, ENV)).toBe("no-link");
    const text = notice.sendAdminNotice.mock.calls[0][0].text("https://mt.test/admin/settings");
    expect(text).toMatch(/^I could not get your group's invite link for Sam K\. Paste the link in Settings/);
    expect(text).not.toMatch(/admin of your WhatsApp group/);
  });
});

describe("L2: the organiser's tap races the after-game question", () => {
  it("stores the tap as the club's yes on the invitation that won", async () => {
    db.clubInvitation.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(OPEN);
    db.$transaction.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    const r = await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: NOW, env: ENV });
    expect(r.ok).toBe(true);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", status: "open", clubYesAt: null, playerYesAt: null },
      data: { clubYesAt: NOW, clubYesById: "org1" },
    });
  });
});

describe("M4: Invite to club only where the pool is on", () => {
  it("refuses for a club with the pool off", async () => {
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: "g@g.us", groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl", featurePlayerPool: false });
    expect(await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: NOW, env: ENV })).toEqual({ ok: false, reason: "not-allowed" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("L6: Join from someone already in the club's group", () => {
  it("is refused and changes nothing", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(OPEN);
    db.membership.findUnique.mockResolvedValue({ leftAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: NOW });
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: NOW, env: ENV })).toBe("member");
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("a member never seen in the group (Liam, Sutton FC, 8 Dec 2026): his Join counts, the organisers are asked", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(OPEN);
    db.membership.findUnique.mockResolvedValue({ leftAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: null });
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: NOW, env: ENV })).toBe("waiting-club");
    expect(db.clubInvitation.updateMany).toHaveBeenCalled();
  });
});

describe("the after-game question an hour after the game (Liam, Sutton FC, 8 Dec 2026)", () => {
  // Tue 8 Dec 2026, 21:30 London (GMT), 60 minutes: ended 22:30.
  const KICK = new Date("2026-12-08T21:30:00Z");
  const MATCH = { id: "m1", date: KICK, status: "COMPLETED", activity: { orgId: "o1", matchDurationMins: 60, org: { quietHoursEnabled: true, quietHoursFrom: "23:00", quietHoursTo: "09:00" } } };
  // His pool place: booked (the 24-hour window not closed), attendance
  // CONFIRMED, the match COMPLETED; his membership's guest marks cleared,
  // never seen in the group.
  const LIAM_GAME = { userId: "u1", orgId: "o1", match: { matchId: "m1", kickoff: KICK, durationMins: 60, status: "COMPLETED" }, attendance: "CONFIRMED", recorded: "booked", settled: false, source: "pool", fromClub: null };
  const LIAM = { userId: "u1", name: "Liam Test", member: true, inGroup: false, pool: "active", poolSports: [], invitation: "none" };

  beforeEach(() => {
    db.match.findMany.mockResolvedValue([MATCH]);
    db.membership.findMany.mockResolvedValue([]);
    db.guestPlace.findMany.mockResolvedValue([{ userId: "u1", orgId: "o1", matchId: "m1" }]);
    db.clubInvitation.findMany.mockResolvedValue([]);
    db.clubInvitation.create.mockResolvedValue({ id: "inv9" });
    db.platformJob.findMany.mockResolvedValue([]);
    loaded.games = [LIAM_GAME];
    loaded.people = [LIAM];
  });

  it("outside quiet hours an hour after the game: asked, although his result is still booked and he is a member", async () => {
    db.match.findMany.mockResolvedValue([{ ...MATCH, activity: { ...MATCH.activity, org: { quietHoursEnabled: false, quietHoursFrom: null, quietHoursTo: null } } }]);
    expect((await sweepClubInvitations(new Date("2026-12-08T23:31:00Z"), ENV)).asked).toBe(1);
    expect(db.clubInvitation.create).toHaveBeenCalledWith({ data: { orgId: "o1", userId: "u1", matchId: "m1", origin: "after-game", createdAt: new Date("2026-12-08T23:31:00Z") }, select: { id: true } });
    expect(jobs.queuePlatformDm).toHaveBeenCalledWith(expect.objectContaining({ purpose: "club-invite-ask", phone: "+447700900123" }));
  });

  it("due inside the club's quiet hours: nothing at 23:31, asked at 09:00", async () => {
    expect((await sweepClubInvitations(new Date("2026-12-08T23:31:00Z"), ENV)).asked).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
    expect((await sweepClubInvitations(new Date("2026-12-09T09:00:00Z"), ENV)).asked).toBe(1);
  });

  it("not asked: seen in the club's group, or marked a no-show before the ask", async () => {
    const at = new Date("2026-12-09T09:00:00Z");
    loaded.people = [{ ...LIAM, inGroup: true }];
    expect((await sweepClubInvitations(at, ENV)).asked).toBe(0);
    loaded.people = [LIAM];
    loaded.games = [{ ...LIAM_GAME, recorded: "no-show" }];
    expect((await sweepClubInvitations(at, ENV)).asked).toBe(0);
    expect(db.clubInvitation.create).not.toHaveBeenCalled();
  });
});

describe("M3: a stopped or deleted profile gets no link and no closing line", () => {
  it("stopped: the link is not queued", async () => {
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: null, groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl", featurePlayerPool: true });
    db.clubInvitation.findUnique.mockResolvedValue({ ...OPEN, status: "accepted", playerYesAt: NOW });
    db.poolProfile.findUnique.mockResolvedValue({ language: "en", status: "stopped" });
    expect(await deliverInviteLink("inv1", NOW, ENV)).toBe("nothing");
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("deleted (he came through the pool, no profile now): the link is not queued", async () => {
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: null, groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl", featurePlayerPool: true });
    db.clubInvitation.findUnique.mockResolvedValue({ ...OPEN, status: "accepted", playerYesAt: NOW });
    db.poolProfile.findUnique.mockResolvedValue(null);
    db.guestPlace.findFirst.mockResolvedValue({ id: "gp1" });
    expect(await deliverInviteLink("inv1", NOW, ENV)).toBe("nothing");
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("L10: his yes, told to the organisers in HQ, is a question a YES answers", () => {
  it("in the admin group: the notice invites a YES there, and carries its ask ref to be logged once claimed", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(OPEN);
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: "g@g.us", groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl", featurePlayerPool: true });
    notice.sendAdminNotice.mockImplementation(async (req: { text: (l: string, a: string) => string }) => ({ channel: "admin-group", queued: 1, groupText: req.text("https://mt.test/admin/guests?tab=history", "group") }));
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: NOW, env: ENV })).toBe("waiting-club");
    const req = notice.sendAdminNotice.mock.calls[0][0];
    const inHq = req.text("https://mt.test/admin/guests?tab=history", "group");
    expect(inHq).toBe(
      "🙋 Sam K played with you on  as a guest and wants to join your group. Say *@Match Time YES* here to send them the group's invite link, or tap Send the invite link on their card: https://mt.test/admin/guests?tab=history",
    );
    // Logged as MatchTime's question when the post is CLAIMED (it may be
    // held through quiet hours or a mute), never at queue time (review of
    // 2c0fab5a, 1): the ask ref rides on the job.
    expect(req.hqAskRef).toBe("join-request:inv1");
    expect(hqLog.recordMatchTimeQuestion).not.toHaveBeenCalled();
  });

  it("by DM (no admin group): the notice is today's, and nothing is logged", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(OPEN);
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: "g@g.us", groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl", featurePlayerPool: true });
    notice.sendAdminNotice.mockResolvedValue({ channel: "dm", queued: 1 });
    await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: NOW, env: ENV });
    expect(notice.sendAdminNotice.mock.calls[0][0].text("https://mt.test/r/x", "dm")).toMatch(/To send them the group's invite link, tap Send the invite link on their card: https:\/\/mt\.test\/r\/x$/);
    expect(hqLog.recordMatchTimeQuestion).not.toHaveBeenCalled();
  });
});

describe("the platform switch OFF stops new invitations and link DMs, and only holds them (review of #430)", () => {
  it("Invite to club (and HQ YES, the same door) is refused with nothing written, even with the club's flag on", async () => {
    for (const env of [OFF, { GROUP_INVITE_CODE_JOBS: "1" }]) {
      expect(await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: NOW, env })).toEqual({ ok: false, reason: "not-allowed" });
    }
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("an accepted invitation's link is held: no DM, no Pi job, no notice, and it stays waiting", async () => {
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: null, groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl", featurePlayerPool: true });
    db.clubInvitation.findUnique.mockResolvedValue({ ...OPEN, status: "accepted", playerYesAt: NOW });
    expect(await deliverInviteLink("inv1", NOW, OFF)).toBe("held");
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(jobs.queuePlatformInviteCode).not.toHaveBeenCalled();
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
    // Back on: the same invitation gets its link.
    expect(await deliverInviteLink("inv1", NOW, ENV)).toBe("queued");
  });

  it("the Pi's invite code arriving while OFF: the link is not sent (the sweep retries once it is on)", async () => {
    db.platformJob.findUnique.mockResolvedValue({ kind: "invite-code", refId: "inv1" });
    await onInviteCodeReported("job1", { outcome: "sent", inviteCode: "AbCdEfGhIjKl" } as never, NOW, OFF);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("the sweep asks no guest after a game and retries no link while OFF", async () => {
    db.clubInvitation.findMany.mockResolvedValue([]);
    db.platformJob.findMany.mockResolvedValue([]);
    await sweepClubInvitations(NOW, OFF);
    expect(db.match.findMany).not.toHaveBeenCalled();
    for (const [arg] of db.clubInvitation.findMany.mock.calls) expect(arg.where.status).not.toBe("accepted");
  });
});

describe("the reminder: every 24 hours, at most 7, until he answers (T562)", () => {
  // Wed 9 Dec 2026 12:00 London: his ask went 24 hours ago, at midday.
  const NOON = new Date("2026-12-09T12:00:00Z");
  const ASK_SENT = new Date("2026-12-08T12:00:00Z");
  const ORG = { name: "FNF", language: "en", quietHoursEnabled: true, quietHoursFrom: "23:00", quietHoursTo: "09:00" };
  const ROW = { id: "inv1", orgId: "o1", userId: "u1", origin: "after-game", status: "open", playerYesAt: null, remindersSent: 0, lastRemindedAt: null, org: ORG };
  const SAM = { userId: "u1", name: "Sam Kerr", member: false, inGroup: false, pool: "active", poolSports: [], invitation: "asked" };
  const isReminderRead = (arg: { where: Record<string, unknown> }) => "remindersSent" in arg.where;
  const reminderRows = (rows: unknown[]) =>
    db.clubInvitation.findMany.mockImplementation(async (arg: { where: Record<string, unknown> }) => (isReminderRead(arg) ? rows : []));

  beforeEach(() => {
    db.match.findMany.mockResolvedValue([]);
    db.platformJob.findMany.mockImplementation(async (arg: { where: { purpose?: unknown } }) =>
      arg.where.purpose === "club-invite-ask" ? [{ refId: "inv1", sentAt: ASK_SENT }, { refId: "inv2", sentAt: ASK_SENT }] : [],
    );
    db.user.findMany.mockResolvedValue([{ id: "u1", phoneNumber: "+447700900123" }]);
    db.poolBlock.findMany.mockResolvedValue([]);
    loaded.people = [SAM];
    reminderRows([ROW]);
  });

  it("the candidates in SQL: not reminded in the last 23 hours, asked at least 24 hours ago", async () => {
    await sweepClubInvitations(NOON, ENV);
    const call = db.clubInvitation.findMany.mock.calls.find(([arg]) => isReminderRead(arg))!;
    expect(call[0].where).toMatchObject({
      OR: [{ lastRemindedAt: null }, { lastRemindedAt: { lte: new Date(NOON.getTime() - 23 * 3600_000) } }],
      createdAt: { lte: new Date(NOON.getTime() - 24 * 3600_000) },
    });
  });

  it("cheap when nothing is due: the candidates and their asks are read, nothing about the players", async () => {
    await sweepClubInvitations(new Date("2026-12-09T11:00:00Z"), ENV);
    expect(loadGuestFacts).not.toHaveBeenCalled();
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(db.user.findUnique).not.toHaveBeenCalled();
    expect(db.poolBlock.findMany).not.toHaveBeenCalled();
  });

  it("he blocked this club himself: no reminder", async () => {
    db.poolBlock.findMany.mockResolvedValue([{ orgId: "o1", userId: "u1" }]);
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(0);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(db.poolBlock.findMany.mock.calls[0][0].where).toMatchObject({ by: "player" });
  });

  it("two clubs' invitations due for one player: one reminder this poll, the other waits", async () => {
    reminderRows([ROW, { ...ROW, id: "inv2", orgId: "o2", org: { ...ORG, name: "Hammers" } }]);
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(1);
    expect(jobs.queuePlatformDm).toHaveBeenCalledTimes(1);
  });

  it("due: claims it (compare-and-set) and queues the after-game reminder in the same transaction", async () => {
    const out = await sweepClubInvitations(NOON, ENV);
    expect(out.reminded).toBe(1);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", status: "open", playerYesAt: null, remindersSent: 0 },
      data: { remindersSent: { increment: 1 }, lastRemindedAt: NOON },
    });
    expect(db.$transaction).toHaveBeenCalled();
    expect(jobs.queuePlatformDm).toHaveBeenCalledWith(
      expect.objectContaining({
        phone: "+447700900123",
        purpose: "club-invite-reminder",
        refId: "inv1",
        text: "Still keen to join *FNF*'s group for future games? Tap Yes or No here: https://mt.test/r/x",
        client: db,
      }),
    );
  });

  it("the reading: open, unanswered, the two origins only, under 7 sent, clubs with the pool on", async () => {
    await sweepClubInvitations(NOON, ENV);
    const call = db.clubInvitation.findMany.mock.calls.find(([arg]) => isReminderRead(arg))!;
    expect(call[0].where).toMatchObject({
      status: "open",
      playerYesAt: null,
      origin: { in: ["after-game", "organiser"] },
      remindersSent: { lt: 7 },
      org: { featurePlayerPool: true },
    });
  });

  it("an organiser's Invite to club gets the organiser's reminder", async () => {
    reminderRows([{ ...ROW, origin: "organiser" }]);
    await sweepClubInvitations(NOON, ENV);
    expect(jobs.queuePlatformDm).toHaveBeenCalledWith(
      expect.objectContaining({ text: "*FNF* would still love to have you in their group for future games. Tap Yes or No here: https://mt.test/r/x" }),
    );
  });

  it("in Turkish when his language is Turkish", async () => {
    db.poolProfile.findUnique.mockResolvedValue({ language: "tr", status: "active" });
    await sweepClubInvitations(NOON, ENV);
    const text = jobs.queuePlatformDm.mock.calls[0][0].text as string;
    expect(text).toContain("*FNF*");
    expect(text).not.toContain("Still keen");
  });

  it("another sweep claimed it first: nothing queued", async () => {
    db.clubInvitation.updateMany.mockResolvedValue({ count: 0 });
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(0);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("a DM the queue refuses still uses the reminder up (not retried every poll); any other failure undoes the claim", async () => {
    jobs.queuePlatformDm.mockRejectedValueOnce(Object.assign(new Error("no MatchTime user has this number"), { name: "PlatformDmRefused" }));
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(0);
    expect(db.clubInvitation.updateMany).toHaveBeenCalledTimes(1);
    db.$transaction.mockRejectedValueOnce(new Error("db down"));
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(0);
  });

  it("not 24 hours since the ask went yet: nothing claimed, nothing queued", async () => {
    expect((await sweepClubInvitations(new Date("2026-12-09T11:59:00Z"), ENV)).reminded).toBe(0);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("the ask never went (no sent ask job): nothing", async () => {
    db.platformJob.findMany.mockResolvedValue([]);
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(0);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("he is in the club's group now: nothing", async () => {
    loaded.people = [{ ...SAM, inGroup: true }];
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(0);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("his pool profile is stopped: nothing", async () => {
    loaded.people = [{ ...SAM, pool: "stopped" }];
    expect((await sweepClubInvitations(NOON, ENV)).reminded).toBe(0);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("inside the club's quiet hours: held, nothing claimed", async () => {
    expect((await sweepClubInvitations(new Date("2026-12-09T23:30:00Z"), ENV)).reminded).toBe(0);
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("the platform switch off: no reminder is even looked for", async () => {
    await sweepClubInvitations(NOON, OFF);
    expect(db.clubInvitation.findMany.mock.calls.some(([arg]) => isReminderRead(arg))).toBe(false);
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("a reminder queued but not sent yet is taken back once it is no longer true (T562 review)", () => {
  const reminderCancel = () => jobs.cancelQueuedPlatformDms.mock.calls.filter(([a]) => (a.purposes as string[]).includes("club-invite-reminder"));

  it("his Join (waiting on the club): the invitation's queued reminder is cancelled", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(OPEN);
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: NOW, env: ENV })).toBe("waiting-club");
    expect(reminderCancel()).toEqual([[expect.objectContaining({ purposes: ["club-invite-reminder"], refIds: ["inv1"], now: NOW })]]);
  });

  it("his No thanks: cancelled", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(OPEN);
    await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "no", now: NOW, env: ENV });
    expect(reminderCancel()).toEqual([[expect.objectContaining({ purposes: ["club-invite-reminder"], refIds: ["inv1"] })]]);
  });

  it("a step that keeps it open and unanswered (the club's yes first) cancels nothing", async () => {
    db.clubInvitation.findFirst.mockResolvedValue(OPEN);
    db.organisation.findUnique.mockResolvedValue({ name: "FNF", language: "en", whatsappGroupId: null, groupInviteLink: "https://chat.whatsapp.com/AbCdEfGhIjKl", featurePlayerPool: true });
    facts.state = "available";
    await answerAsClub({ orgId: "o1", userId: "u1", actorId: "org1", answer: "yes", now: NOW, env: ENV });
    expect(reminderCancel()).toEqual([]);
  });

  it("a failed cancel never undoes his answer", async () => {
    db.clubInvitation.findUnique.mockResolvedValue(OPEN);
    jobs.cancelQueuedPlatformDms.mockRejectedValueOnce(new Error("db"));
    expect(await answerAsPlayer({ invitationId: "inv1", userId: "u1", answer: "join", now: NOW, env: ENV })).toBe("waiting-club");
  });

  it("cancelQueuedReminders: every queued reminder of his open invitations (his pause)", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ id: "inv1" }, { id: "inv2" }]);
    await cancelQueuedReminders("u1", "he paused", NOW);
    expect(db.clubInvitation.findMany).toHaveBeenCalledWith({ where: { userId: "u1", status: "open" }, select: { id: true } });
    expect(jobs.cancelQueuedPlatformDms).toHaveBeenCalledWith({ purposes: ["club-invite-reminder"], refIds: ["inv1", "inv2"], reason: "he paused", now: NOW });
    jobs.cancelQueuedPlatformDms.mockClear();
    db.clubInvitation.findMany.mockResolvedValue([]);
    await cancelQueuedReminders("u1", "he paused", NOW);
    expect(jobs.cancelQueuedPlatformDms).not.toHaveBeenCalled();
  });
});
