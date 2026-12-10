/**
 * A welcome DM held overnight (a join between 22:00 and 08:00 London) goes
 * out at 08:00 only if the player is still an ordinary member of the club
 * then (review of the welcome DM, 10 Dec 2026). End to end through the real
 * `computeDuePosts` (Prisma mocked, the proxy pattern of
 * pay-link-send-time-scheduler.test.ts). No model, nothing sent.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Overrides = Record<string, Record<string, (...a: unknown[]) => unknown>>;
const overrides: Overrides = {};

function defaultFor(method: string) {
  if (method === "findMany" || method === "groupBy") return async () => [];
  if (method === "count") return async () => 0;
  if (method === "findFirst" || method === "findUnique") return async () => null;
  return async () => ({});
}

vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get: (_t, model: string) =>
        new Proxy({}, { get: (_t2, method: string) => overrides[model]?.[method] ?? defaultFor(method) }),
    },
  ),
}));

vi.mock("@/lib/org-features", () => ({
  getOrgFeatures: async () => ({
    botEnabled: true,
    attendance: true,
    bench: true,
    teamBalancing: true,
    momVoting: true,
    playerRating: true,
    reminders: true,
    statsQa: true,
    paymentTracking: false,
    paymentCollection: false,
    squadFromList: false,
    language: "en",
    rollingSquad: false,
    benchPickMode: "first-come",
    badgeAnnouncements: false,
    squadMode: "weekly",
  }),
}));
vi.mock("@/lib/message-analyzer", () => ({ composeChaseText: async () => "MODEL TEXT" }));
vi.mock("@/lib/team-proposal", () => ({ teamProposalJobs: async () => 0 }));

import { computeDuePosts } from "@/lib/bot-scheduler";
import { welcomeDmKey } from "@/lib/welcome-dm-rules";

const GROUP = "group-sutton@g.us";
const ORG_ID = "org-sutton";
const EIGHT = new Date("2026-12-11T08:00:00Z");
const NOW = new Date("2026-12-11T08:00:20Z");

const welcome = (userId: string, phone: string, i: number) => ({
  id: `welcome-${userId}`,
  orgId: ORG_ID,
  kind: "dm",
  phone,
  text: `👋 Welcome to *Sutton FC*!`,
  pollQuestion: null,
  pollOptions: [] as string[],
  pollMulti: false,
  sendAfter: EIGHT,
  sentAt: null as Date | null,
  createdAt: new Date(EIGHT.getTime() - 8 * 3600_000 + i),
  priority: 0,
  matchId: null,
  aboutKey: welcomeDmKey(ORG_ID, userId) as string | null,
  mentions: [] as string[],
});

const deleted: unknown[] = [];

function setWorld(memberships: Array<{ userId: string; role: string; leftAt: Date | null }>) {
  for (const k of Object.keys(overrides)) delete overrides[k];
  deleted.length = 0;
  const table = [
    welcome("liam", "447700900001", 0),
    welcome("sam", "447700900002", 1),
    { ...welcome("note", "447700900003", 2), id: "plain", aboutKey: null, text: "Reminder" },
  ];
  overrides.organisation = {
    findFirst: async () => ({ id: ORG_ID, name: "Sutton FC", whatsappGroupId: GROUP, whatsappBotEnabled: true, approvedAt: null, setupStage: "live", language: "en" }),
  };
  overrides.botJob = {
    findMany: async (args: unknown) => ((args as { where: { sentAt?: null } }).where.sentAt === null ? table.filter((j) => j.sentAt === null) : []),
    deleteMany: async (args: unknown) => {
      deleted.push(args);
      return { count: 1 };
    },
  };
  overrides.membership = {
    findMany: async (args: unknown) => {
      const a = args as { where: { OR?: unknown[] } };
      return a.where?.OR ? memberships.map((m) => ({ ...m, orgId: ORG_ID })) : [];
    },
  };
  overrides.user = {
    findMany: async (args: unknown) => {
      const a = args as { where: { id?: { in?: string[] } }; select?: { isSuperadmin?: true } };
      return a.select?.isSuperadmin ? (a.where?.id?.in ?? []).map((id) => ({ id, isSuperadmin: false })) : [];
    },
  };
}

const dmKeys = (r: Awaited<ReturnType<typeof computeDuePosts>>) => (r?.instructions ?? []).filter((i) => i.kind === "dm").map((i) => i.key);

beforeEach(() => setWorld([]));

describe("welcomes held overnight, checked at 08:00", () => {
  it("the player who left the group at night gets nothing and his job is deleted; the one still in gets his", async () => {
    setWorld([
      { userId: "liam", role: "PLAYER", leftAt: null },
      { userId: "sam", role: "PLAYER", leftAt: new Date("2026-12-11T01:00:00Z") },
    ]);
    const keys = dmKeys(await computeDuePosts(GROUP, NOW));
    expect(keys).toContain("botjob-welcome-liam");
    expect(keys).not.toContain("botjob-welcome-sam");
    expect(keys).toContain("botjob-plain");
    expect(deleted).toEqual([{ where: { id: { in: ["welcome-sam"] }, sentAt: null } }]);
  });
});
