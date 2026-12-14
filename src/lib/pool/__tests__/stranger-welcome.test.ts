/**
 * A STRANGER'S DM GETS ONE WELCOME (Kemal, 14 Dec 2026, T606 part B): the
 * writer. On the FACT that the sender is a stranger (whatever he wrote, no
 * model), one welcome on the platform channel, at most once per number per
 * rolling 7 days (a SentNotification key claimed in the same transaction as
 * the job). Never to a club member or guest, a player list member, a
 * pending sign-up, an organiser mid connect, a group, a broadcast or
 * MatchTime's own number. A small in-memory database; no network, no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const world = vi.hoisted(() => ({
  users: [] as Row[],
  memberships: [] as Row[],
  poolProfiles: [] as Row[],
  clubConnects: [] as Row[],
  onboarding: [] as Row[],
  phoneOtps: [] as Row[],
  unsolicited: [] as Row[],
  sent: [] as Row[],
  jobs: [] as Row[],
  failQueue: null as Error | null,
}));

vi.mock("@/lib/db", () => {
  const inList = (v: unknown, cond: unknown) =>
    cond && typeof cond === "object" && "in" in (cond as Row) ? ((cond as { in: unknown[] }).in ?? []).includes(v) : v === cond;
  const matchWhere = (row: Row, where: Row | undefined): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([k, cond]) => {
      if (k === "OR") return (cond as Row[]).some((w) => matchWhere(row, w));
      if (cond && typeof cond === "object" && "startsWith" in (cond as Row)) return String(row[k] ?? "").startsWith(String((cond as Row).startsWith));
      return inList(row[k], cond);
    });
  };
  const table = (rows: () => Row[]) => ({
    findMany: async (a: { where?: Row } = {}) => rows().filter((r) => matchWhere(r, a.where)),
    count: async (a: { where?: Row } = {}) => rows().filter((r) => matchWhere(r, a.where)).length,
    findFirst: async (a: { where?: Row; orderBy?: Row } = {}) => {
      const hits = rows().filter((r) => matchWhere(r, a.where));
      hits.sort((x, y) => (y.createdAt as Date).getTime() - (x.createdAt as Date).getTime());
      return hits[0] ?? null;
    },
  });
  const sentNotification = (created: Row[]) => ({
    ...table(() => world.sent),
    create: async (a: { data: Row }) => {
      if (world.sent.some((r) => r.key === a.data.key)) throw Object.assign(new Error("unique"), { code: "P2002" });
      const row = { id: `sn-${world.sent.length + 1}`, createdAt: new Date(), ...a.data };
      world.sent.push(row);
      created.push(row);
      return row;
    },
  });
  const client = (created: Row[]): Row => ({
    user: table(() => world.users),
    membership: table(() => world.memberships),
    poolProfile: table(() => world.poolProfiles),
    clubConnect: table(() => world.clubConnects),
    onboardingSession: table(() => world.onboarding),
    phoneOtp: table(() => world.phoneOtps),
    unsolicitedGroup: table(() => world.unsolicited),
    sentNotification: sentNotification(created),
  });
  const db: Row = {
    ...client([]),
    // Interactive transaction: a throw inside rolls back what IT created.
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const created: Row[] = [];
      try {
        return await fn(client(created));
      } catch (e) {
        for (const row of created) world.sent.splice(world.sent.indexOf(row), 1);
        throw e;
      }
    },
  };
  return { db };
});

vi.mock("@/lib/platform-jobs", async (orig) => {
  const actual = await orig<typeof import("@/lib/platform-jobs")>();
  return {
    ...actual,
    queuePlatformDm: vi.fn(async (args: Row) => {
      if (world.failQueue) throw world.failQueue;
      world.jobs.push(args);
      return { id: `job-${world.jobs.length}`, channel: args.replyTo ?? "baileys" };
    }),
  };
});

import { PlatformDmRefused } from "@/lib/platform-jobs";
import { welcomeStrangerOnce } from "../stranger-welcome";

const STRANGER = "447700900777";
const NOW = new Date("2026-12-14T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
// The pool's master switch, resolved for the request (`switch-env.ts`): on.
const POOL_ON = { MT_POOL_OPEN: "1" };
const welcome = (over: Partial<Parameters<typeof welcomeStrangerOnce>[0]> = {}) =>
  welcomeStrangerOnce({ phone: STRANGER, senderAltPhone: null, userId: null, channel: "baileys", now: NOW, env: POOL_ON, ...over });

beforeEach(() => {
  for (const k of ["users", "memberships", "poolProfiles", "clubConnects", "onboarding", "phoneOtps", "unsolicited", "sent", "jobs"] as const) world[k].length = 0;
  world.failQueue = null;
  process.env.MATCHTIME_WA_NUMBER = "447700900001";
  process.env.WA_CLOUD_NUMBER = "447700900002";
  process.env.NEXTAUTH_URL = "https://matchtime.ai";
});

describe("a stranger gets one welcome", () => {
  it("queues the welcome to his number, as an answer on the channel he wrote on, with the /play?src=dm link", async () => {
    expect(await welcome({ channel: "cloud" })).toEqual({ queued: true, lang: "en" });
    expect(world.jobs).toHaveLength(1);
    const job = world.jobs[0];
    expect(job.phone).toBe(STRANGER);
    expect(job.purpose).toBe("stranger-welcome");
    expect(job.replyTo).toBe("cloud");
    expect(job.text).toContain("https://matchtime.ai/play?src=dm");
    expect(world.sent.map((r) => [r.key, r.kind])).toEqual([[`stranger-welcome:${STRANGER}:1`, "stranger-welcome"]]);
  });

  it("a +90 number hears it in Turkish", async () => {
    expect(await welcome({ phone: "905321234567" })).toEqual({ queued: true, lang: "tr" });
    expect(world.jobs[0].text).toMatch(/ücretsiz/);
  });

  it("a second DM within 7 days gets nothing; after 7 days, one more", async () => {
    expect((await welcome()).queued).toBe(true);
    expect(await welcome({ now: new Date(NOW.getTime() + 6 * DAY) })).toEqual({ queued: false, why: "welcomed-recently" });
    expect(world.jobs).toHaveLength(1);
    // The row's own clock is what counts: move it back 7 days.
    world.sent[0].createdAt = new Date(NOW.getTime() - 7 * DAY);
    expect((await welcome()).queued).toBe(true);
    expect(world.jobs).toHaveLength(2);
    expect(world.sent.map((r) => r.key)).toEqual([`stranger-welcome:${STRANGER}:1`, `stranger-welcome:${STRANGER}:2`]);
  });

  it("two racing requests: the key is claimed once, so one welcome", async () => {
    const [a, b] = await Promise.all([welcome(), welcome()]);
    expect([a.queued, b.queued].filter(Boolean)).toHaveLength(1);
    expect(world.jobs).toHaveLength(1);
  });

  it("a refused job claims nothing (the key is rolled back) and says why", async () => {
    world.failQueue = new PlatformDmRefused("no MatchTime user has this number", "number-not-known");
    expect(await welcome()).toEqual({ queued: false, why: "refused" });
    expect(world.sent).toEqual([]);
  });

  it("a User with no club and no player list profile (signed up on the web, or left every club) is a stranger too", async () => {
    world.users.push({ id: "u1", phoneNumber: `+${STRANGER}` });
    world.memberships.push({ userId: "u1", orgId: "o1", leftAt: new Date("2026-01-01") });
    expect((await welcome({ userId: "u1" })).queued).toBe(true);
  });
});

describe("never a member, a player list member, or anyone mid sign-up", () => {
  const expectNone = async (over: Partial<Parameters<typeof welcomeStrangerOnce>[0]> = {}) => {
    expect(await welcome(over)).toEqual({ queued: false, why: "not-a-stranger" });
    expect(world.jobs).toEqual([]);
    expect(world.sent).toEqual([]);
  };

  it("a club member (found by his number)", async () => {
    world.users.push({ id: "u1", phoneNumber: `+${STRANGER}` });
    world.memberships.push({ userId: "u1", orgId: "o1", leftAt: null, guestMatchId: null });
    await expectNone();
  });

  it("a guest of a club", async () => {
    world.users.push({ id: "u1", phoneNumber: `+${STRANGER}` });
    world.memberships.push({ userId: "u1", orgId: "o1", leftAt: null, guestMatchId: "m1" });
    await expectNone();
  });

  it("a member known by the resolved user id, or by the envelope's other number", async () => {
    world.users.push({ id: "u1", phoneNumber: "+447700900999" });
    world.memberships.push({ userId: "u1", orgId: "o1", leftAt: null });
    await expectNone({ userId: "u1" });
    // A second, different number on the envelope: unsure who he is, silence.
    expect((await welcome({ senderAltPhone: "447700900999" })).queued).toBe(false);
    expect(world.jobs).toEqual([]);
  });

  it("a player list member, whatever his status", async () => {
    world.users.push({ id: "u1", phoneNumber: `+${STRANGER}` });
    for (const status of ["active", "paused", "stopped", "pending-verify"]) {
      world.poolProfiles.length = 0;
      world.poolProfiles.push({ id: "p1", userId: "u1", status });
      await expectNone();
    }
  });

  it("a pending sign-up waiting on his number", async () => {
    world.poolProfiles.push({ id: "p1", userId: null, status: "pending-verify", claimPhone: STRANGER });
    await expectNone();
  });

  it("an organiser mid club connect, or the person who added MatchTime to a group being set up", async () => {
    world.clubConnects.push({ id: "c1", userId: "u9", phone: STRANGER });
    await expectNone();
    world.clubConnects.length = 0;
    world.onboarding.push({ id: "s1", addedByPhone: `+${STRANGER}` });
    await expectNone();
  });
});

describe("never anyone who is not a person's own number", () => {
  it("no phone (an @lid with no resolved number), a group, a status broadcast, a newsletter, MatchTime's own numbers", async () => {
    expect(await welcome({ phone: "" })).toEqual({ queued: false, why: "no-phone" });
    expect((await welcome({ phone: "120363025246125486@g.us" })).queued).toBe(false);
    expect((await welcome({ phone: "status@broadcast" })).queued).toBe(false);
    expect((await welcome({ phone: "120363123456789012@newsletter" })).queued).toBe(false);
    expect(await welcome({ phone: "447700900001" })).toEqual({ queued: false, why: "own-number" });
    expect(await welcome({ phone: "447700900002" })).toEqual({ queued: false, why: "own-number" });
    expect(world.jobs).toEqual([]);
    expect(world.sent).toEqual([]);
  });
});

describe("the pool's master switch (review item 5)", () => {
  it("off, or never resolved for the request: no welcome, nothing claimed, exactly as before this change", async () => {
    expect(await welcome({ env: { MT_POOL_OPEN: "0" } })).toEqual({ queued: false, why: "pool-off" });
    expect(await welcome({ env: {} })).toEqual({ queued: false, why: "pool-off" });
    expect(world.jobs).toEqual([]);
    expect(world.sent).toEqual([]);
  });
});

describe("never anyone MatchTime may already know (review item 6)", () => {
  const expectNone = async (over: Partial<Parameters<typeof welcomeStrangerOnce>[0]> = {}) => {
    expect((await welcome(over)).queued).toBe(false);
    expect(world.jobs).toEqual([]);
    expect(world.sent).toEqual([]);
  };

  it("a web sign-up code asked for his number (PhoneOtp), used or not, however old", async () => {
    world.phoneOtps.push({ id: "otp1", phone: STRANGER, usedAt: null, createdAt: new Date(NOW.getTime() - 90 * DAY) });
    await expectNone();
  });

  it("a User row that was never in any club (signed up on the web, mid setup), found by number or by id", async () => {
    world.users.push({ id: "u1", phoneNumber: `+${STRANGER}` });
    await expectNone();
    world.users[0].phoneNumber = "+447700900999";
    await expectNone({ userId: "u1" });
  });

  it("a User who is the captured admin of a club being set up", async () => {
    world.users.push({ id: "u1", phoneNumber: `+${STRANGER}` });
    world.memberships.push({ userId: "u1", orgId: "o1", leftAt: new Date("2026-01-01") });
    world.onboarding.push({ id: "s1", adminUserId: "u1" });
    await expectNone();
  });

  it("his LID known from a club connect DM, the adder of a club being connected, or an unsolicited group add", async () => {
    const lid = "123456789012345@lid";
    world.clubConnects.push({ id: "c1", userId: "u9", phone: "447700900555", dmLid: "123456789012345" });
    await expectNone({ senderLid: lid });
    world.clubConnects[0] = { id: "c1", userId: "u9", phone: "447700900555", addedByLid: "123456789012345" };
    await expectNone({ senderLid: lid });
    world.clubConnects.length = 0;
    world.unsolicited.push({ id: "g1", addedByLid: "123456789012345" });
    await expectNone({ senderLid: lid });
    // An unknown LID changes nothing.
    world.unsolicited.length = 0;
    expect((await welcome({ senderLid: lid })).queued).toBe(true);
  });

  it("a 'phone' that is really his LID", async () => {
    await expectNone({ phone: "123456789012345", senderLid: "123456789012345@lid" });
  });
});
