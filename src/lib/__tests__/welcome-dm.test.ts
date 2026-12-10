/**
 * THE NEW PLAYER WELCOME DM, THE FLOW (10 Dec 2026). The database is
 * mocked: what is read, what is queued, and that a second sighting never
 * queues a second DM (the unique `SentNotification` key, claimed in the
 * same transaction as the job).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const sent = new Set<string>();
  const jobs: Array<Record<string, unknown>> = [];
  const tx = {
    sentNotification: {
      createMany: vi.fn(async ({ data }: { data: Array<{ key: string }> }) => {
        let count = 0;
        for (const d of data) {
          if (sent.has(d.key)) continue;
          sent.add(d.key);
          count++;
        }
        return { count };
      }),
    },
    botJob: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        jobs.push(data);
        return { id: `j${jobs.length}` };
      }),
    },
  };
  return {
    sent,
    jobs,
    tx,
    organisation: { findUnique: vi.fn() },
    membership: { findUnique: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    activity: { findMany: vi.fn() },
    sentNotification: { findMany: vi.fn() },
    botJob: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
});
vi.mock("@/lib/db", () => ({ db }));
vi.mock("../db", () => ({ db }));

import { queueWelcomeDm, welcomeJobVerdicts } from "../welcome-dm";

const SUTTON_ROW = {
  name: "Sutton Football Club",
  language: "en",
  squadMode: "weekly",
  featureAttendance: true,
  featureBench: true,
  featureTeamBalancing: true,
  featureMomVoting: true,
  featurePlayerRating: true,
  featureReminders: true,
  featureStatsQa: true,
  featureSquadFromList: false,
  rollingSquadEnabled: false,
  benchPickMode: "first-come",
  dropOutDeadlineDay: null,
  dropOutDeadlineTime: null,
  listPublishDay: null,
  listPublishTime: null,
  paymentTrackingEnabled: false,
  paymentCollectionEnabled: true,
  stripeConnectAccountId: "acct_x",
  stripeChargesEnabled: true,
  payMethodCard: true,
  payMethodPayByBank: true,
  listAnnouncer: "matchtime",
  momChosenBy: "players",
  featurePlayerPool: true,
};

const DAY = new Date("2026-12-10T18:11:00Z");
const NIGHT = new Date("2026-12-10T23:30:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  db.sent.clear();
  db.jobs.length = 0;
  db.organisation.findUnique.mockResolvedValue(SUTTON_ROW);
  db.membership.findUnique.mockResolvedValue({ role: "PLAYER", leftAt: null });
  db.user.findUnique.mockResolvedValue({ name: "Liam Smith", phoneNumber: "+447700900111" });
  db.activity.findMany.mockResolvedValue([{ name: "Tuesday 7-a-side", time: "21:30" }]);
});

describe("queueWelcomeDm", () => {
  it("a first-time joiner: one DM job, to his number without the +, in the club's words, sent at once by day", async () => {
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY })).toBe("queued");
    expect(db.jobs).toHaveLength(1);
    const job = db.jobs[0];
    // aboutKey: the send-time check finds the club and the person by it.
    expect(job).toMatchObject({ orgId: "sutton", kind: "dm", phone: "447700900111", aboutKey: "welcome-dm:sutton:liam" });
    expect(job.sendAfter).toBeUndefined();
    expect(String(job.text)).toMatch(/^👋 Welcome to \*Sutton Football Club\*, Liam! I'm MatchTime and I help run the Tuesday 7-a-side at 21:30\./);
    expect(String(job.text)).toContain("💷 *Match fees:* after each game I DM you a link to pay by card or bank.");
    expect(db.tx.sentNotification.createMany).toHaveBeenCalledWith({
      data: [{ key: "welcome-dm:sutton:liam", kind: "welcome-dm", targetUser: "liam" }],
      skipDuplicates: true,
    });
  });

  it("idempotent: a later sighting, the sweep or a retry never queues a second one", async () => {
    await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY });
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "new", now: DAY })).toBe("had");
    expect(db.jobs).toHaveLength(1);
  });

  it("the same player joining another club gets that club's welcome", async () => {
    await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY });
    expect(await queueWelcomeDm({ orgId: "other", userId: "liam", join: "first", now: DAY })).toBe("queued");
    expect(db.jobs).toHaveLength(2);
  });

  it("a join at night is held until 08:00 London", async () => {
    await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: NIGHT });
    expect((db.jobs[0].sendAfter as Date).toISOString()).toBe("2026-12-11T08:00:00.000Z");
  });

  it("a member coming back after leaving: nothing read past the decision, nothing queued", async () => {
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "rejoined", now: DAY })).toBe("rejoined");
    expect(db.jobs).toHaveLength(0);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("an organiser (owner or admin) is never welcomed", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "ADMIN", leftAt: null });
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY })).toBe("organiser");
    db.membership.findUnique.mockResolvedValue({ role: "OWNER", leftAt: null });
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY })).toBe("organiser");
    expect(db.jobs).toHaveLength(0);
  });

  it("no phone: nothing queued", async () => {
    db.user.findUnique.mockResolvedValue({ name: "Liam", phoneNumber: null });
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY })).toBe("no-phone");
    expect(db.jobs).toHaveLength(0);
  });

  it("an unknown number with no name: welcomed without a name", async () => {
    db.user.findUnique.mockResolvedValue({ name: null, phoneNumber: "+447700900222" });
    await queueWelcomeDm({ orgId: "sutton", userId: "u2", join: "new", now: DAY });
    expect(String(db.jobs[0].text)).toMatch(/^👋 Welcome to \*Sutton Football Club\*! /);
  });

  it("a Turkish club: the Turkish welcome", async () => {
    db.organisation.findUnique.mockResolvedValue({ ...SUTTON_ROW, language: "tr" });
    await queueWelcomeDm({ orgId: "erdal", userId: "liam", join: "first", now: DAY });
    expect(String(db.jobs[0].text)).toMatch(/^👋 \*Sutton Football Club\* grubuna hoş geldin, Liam!/);
  });

  it("a club with no row, or a membership that left again: nothing", async () => {
    db.organisation.findUnique.mockResolvedValue(null);
    expect(await queueWelcomeDm({ orgId: "gone", userId: "liam", join: "first", now: DAY })).toBe("no-club");
    db.organisation.findUnique.mockResolvedValue(SUTTON_ROW);
    db.membership.findUnique.mockResolvedValue({ role: "PLAYER", leftAt: new Date() });
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY })).toBe("not-member");
    expect(db.jobs).toHaveLength(0);
  });

  it("a failure is caught and reported, never thrown at the join", async () => {
    db.organisation.findUnique.mockRejectedValue(new Error("db down"));
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "liam", join: "first", now: DAY })).toBe("failed");
  });

  it("a MatchTime superadmin joining as a player is never welcomed", async () => {
    db.user.findUnique.mockResolvedValue({ name: "Kemal", phoneNumber: "+447700900111", isSuperadmin: true });
    expect(await queueWelcomeDm({ orgId: "sutton", userId: "k", join: "first", now: DAY })).toBe("superadmin");
    expect(db.jobs).toHaveLength(0);
  });
});

describe("welcomeJobVerdicts: the send-time check on held welcomes", () => {
  const job = (id: string, userId: string) => ({ id, aboutKey: `welcome-dm:sutton:${userId}` });

  beforeEach(() => {
    db.sentNotification.findMany.mockResolvedValue([]);
    db.user.findMany.mockResolvedValue([{ id: "liam", isSuperadmin: false }, { id: "sam", isSuperadmin: false }]);
    db.botJob.deleteMany.mockResolvedValue({ count: 1 });
  });

  it("other jobs get no verdict and no reads", async () => {
    const out = await welcomeJobVerdicts([{ id: "j9", aboutKey: null }, { id: "j8", aboutKey: "m1:fee-confirm" }]);
    expect(out.size).toBe(0);
    expect(db.membership.findMany).not.toHaveBeenCalled();
  });

  it("still a member: send. Left before 08:00: the unsent job is deleted, never sent", async () => {
    db.membership.findMany.mockResolvedValue([
      { userId: "liam", orgId: "sutton", role: "PLAYER", leftAt: null },
      { userId: "sam", orgId: "sutton", role: "PLAYER", leftAt: new Date() },
    ]);
    const out = await welcomeJobVerdicts([job("j1", "liam"), job("j2", "sam")]);
    expect(out.get("j1")).toBe("send");
    expect(out.get("j2")).toBe("drop");
    expect(db.botJob.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["j2"] }, sentAt: null } });
  });

  it("already claimed by the Pi (botjob-<id> row): held, never deleted", async () => {
    db.membership.findMany.mockResolvedValue([{ userId: "sam", orgId: "sutton", role: "PLAYER", leftAt: new Date() }]);
    db.sentNotification.findMany.mockResolvedValue([{ key: "botjob-j2" }]);
    const out = await welcomeJobVerdicts([job("j2", "sam")]);
    expect(out.get("j2")).toBe("hold");
    expect(db.botJob.deleteMany).not.toHaveBeenCalled();
  });

  it("a preview poll writes nothing: a moot job is held, not deleted", async () => {
    db.membership.findMany.mockResolvedValue([{ userId: "sam", orgId: "sutton", role: "PLAYER", leftAt: new Date() }]);
    const out = await welcomeJobVerdicts([job("j2", "sam")], { preview: true });
    expect(out.get("j2")).toBe("hold");
    expect(db.botJob.deleteMany).not.toHaveBeenCalled();
  });

  it("the check fails: every welcome is held this poll, never sent on failure", async () => {
    db.membership.findMany.mockRejectedValue(new Error("db down"));
    const out = await welcomeJobVerdicts([job("j1", "liam")]);
    expect(out.get("j1")).toBe("hold");
  });
});
