/**
 * THE STRANGER'S WELCOME IN THE DM PIPELINE (T606 part B, 14 Dec 2026):
 * the real `handleInboundDm`, a small database (every table empty but the
 * ones the sender is known by), a recording model that answers nothing and
 * no network. A stranger's DM gets one welcome; his second DM within 7 days
 * gets nothing; a club member, a guest and a player list member get no
 * welcome; nor does an @lid sender with no number. No model is asked for
 * the welcome: it is sent on the fact that he is a stranger.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const world = vi.hoisted(() => ({
  users: [] as Row[],
  memberships: [] as Row[],
  poolProfiles: [] as Row[],
  sent: [] as Row[],
  jobs: [] as Row[],
  modelCalls: [] as string[],
  poolOpen: true,
}));

// The pool's master switch as the request resolves it (review item 5).
vi.mock("@/lib/pool/switch-env", () => ({
  poolEnvForApiRequest: async () => ({ ...process.env, MT_POOL_OPEN: world.poolOpen ? "1" : "0" }),
  poolEnvForRequest: async () => ({ ...process.env, MT_POOL_OPEN: world.poolOpen ? "1" : "0" }),
  resolvePoolEnv: async () => ({ ...process.env, MT_POOL_OPEN: world.poolOpen ? "1" : "0" }),
}));

vi.mock("@/lib/db", () => {
  const matchWhere = (row: Row, where: Row | undefined): boolean =>
    !where ||
    Object.entries(where).every(([k, cond]) => {
      if (k === "OR") return (cond as Row[]).some((w) => matchWhere(row, w));
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        const c = cond as Row;
        if ("in" in c) return (c.in as unknown[]).includes(row[k]);
        if ("startsWith" in c) return String(row[k] ?? "").startsWith(String(c.startsWith));
        return false;
      }
      return row[k] === cond;
    });
  const tables: Record<string, () => Row[]> = {
    user: () => world.users,
    membership: () => world.memberships,
    poolProfile: () => world.poolProfiles,
    sentNotification: () => world.sent,
  };
  const handler = (model: string, method: string) => async (a: Row = {}) => {
    const rows = tables[model]?.() ?? [];
    const hits = () => rows.filter((r) => matchWhere(r, a.where as Row));
    switch (method) {
      case "findMany":
        return hits();
      case "findFirst":
      case "findUnique":
        return [...hits()].sort((x, y) => ((y.createdAt as Date)?.getTime() ?? 0) - ((x.createdAt as Date)?.getTime() ?? 0))[0] ?? null;
      case "count":
        return hits().length;
      case "updateMany":
      case "deleteMany":
        return { count: 0 };
      case "groupBy":
        return [];
      case "create": {
        if (model === "sentNotification" && world.sent.some((r) => r.key === (a.data as Row).key)) {
          throw Object.assign(new Error("unique"), { code: "P2002" });
        }
        const row = { id: `new-${model}`, createdAt: new Date(), ...(a.data as Row) };
        if (model === "sentNotification") world.sent.push(row);
        return row;
      }
      default:
        return null;
    }
  };
  const models = new Map<string, unknown>();
  const db: unknown = new Proxy(
    {},
    {
      get(_t, model: string) {
        if (model === "then") return undefined;
        if (model === "$transaction") return async (arg: unknown) => (Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => Promise<unknown>)(db));
        if (model.startsWith("$")) return async () => [];
        if (!models.has(model)) models.set(model, new Proxy({}, { get: (_t2, method: string) => handler(model, method) }));
        return models.get(model);
      },
    },
  );
  return { db };
});

// The job is recorded, not stored: its purpose is registered in
// platform-jobs.ts by the same change.
vi.mock("@/lib/platform-jobs", async (orig) => {
  const actual = await orig<typeof import("@/lib/platform-jobs")>();
  return {
    ...actual,
    queuePlatformDm: vi.fn(async (args: Row) => {
      world.jobs.push(args);
      return { id: `job-${world.jobs.length}`, channel: "baileys" };
    }),
  };
});

// A list member's own DM is answered elsewhere (pool/reply.ts); here it
// answers nothing, so his DM reaches the silent ending.
vi.mock("@/lib/pool/reply", async (orig) => ({ ...(await orig<typeof import("@/lib/pool/reply")>()), answerPoolOfferReply: async () => null }));

// The members' clubs are approved and served, so their DMs run the whole
// pipeline down to its silent ending rather than stopping at the rails.
vi.mock("@/lib/club-approval", async (orig) => ({ ...(await orig<typeof import("@/lib/club-approval")>()), nonServingClubsReason: async () => null }));

// Every model answers nothing and is recorded: the welcome asks none.
vi.mock("@anthropic-ai/sdk", () => {
  class Anthropic {
    messages = {
      create: async () => {
        world.modelCalls.push("raw");
        return { content: [{ type: "text", text: "" }], stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } };
      },
    };
  }
  return { default: Anthropic, Anthropic };
});
vi.mock("@/lib/pipeline/llm", async (orig) => ({
  ...(await orig<typeof import("@/lib/pipeline/llm")>()),
  anthropicModel: () => ({
    name: "recorder",
    async complete(req: { label: string }) {
      world.modelCalls.push(req.label);
      return { text: "{}", stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, ms: 0 };
    },
  }),
}));

import { handleInboundDm, type InboundDm } from "@/lib/inbound-dm";

const STRANGER = "447700900777";
const dm = (over: Partial<InboundDm> = {}): InboundDm => ({ phone: STRANGER, body: "hello, is this the football?", waMessageId: `wa-${Math.random()}`, authorName: "Ali", ...over });
const answer = async (input: InboundDm, channel: "baileys" | "cloud" = "baileys") => {
  const res = await handleInboundDm(input, { channel, request: new Request("http://x/api/whatsapp/dm-reply", { method: "POST" }) });
  return res.json();
};

const ENV_KEYS = ["ANTHROPIC_API_KEY", "MATCHTIME_WA_NUMBER", "WA_CLOUD_NUMBER", "NEXTAUTH_URL", "SELF_JOIN_ENABLED"] as const;
let env: Record<string, string | undefined>;
beforeAll(() => {
  env = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.ANTHROPIC_API_KEY = "test-recorder-no-network";
  process.env.MATCHTIME_WA_NUMBER = "447700900001";
  process.env.WA_CLOUD_NUMBER = "447700900002";
  process.env.NEXTAUTH_URL = "https://matchtime.ai";
  delete process.env.SELF_JOIN_ENABLED;
  vi.stubGlobal("fetch", async () => {
    throw new Error("no network");
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
beforeEach(() => {
  for (const k of ["users", "memberships", "poolProfiles", "sent", "jobs", "modelCalls"] as const) world[k].length = 0;
  world.poolOpen = true;
});

const welcomeJobs = () => world.jobs.filter((j) => j.purpose === "stranger-welcome");

describe("a stranger's DM", () => {
  it("gets one welcome with the join link, on the channel he wrote on, and no model is asked", async () => {
    expect(await answer(dm(), "cloud")).toEqual({ ok: true, handled: "stranger-welcome" });
    expect(welcomeJobs()).toHaveLength(1);
    expect(welcomeJobs()[0]).toMatchObject({ phone: STRANGER, replyTo: "cloud" });
    expect(String(welcomeJobs()[0].text)).toContain("https://matchtime.ai/play?src=dm");
    expect(world.modelCalls).toEqual([]);
  });

  it("his second DM within 7 days gets nothing", async () => {
    await answer(dm());
    expect(await answer(dm({ body: "hello??" }))).toEqual({ ok: true, ignored: "unknown-sender" });
    expect(welcomeJobs()).toHaveLength(1);
  });

  it("an @lid sender with no number gets nothing", async () => {
    expect(await answer(dm({ phone: "", senderLid: "123456789012345@lid" }))).toEqual({ ok: true, ignored: "unknown-sender" });
    expect(welcomeJobs()).toEqual([]);
  });

  it("MatchTime's own number gets nothing", async () => {
    expect(await answer(dm({ phone: "447700900001" }))).toEqual({ ok: true, ignored: "unknown-sender" });
    expect(welcomeJobs()).toEqual([]);
  });

  it("a User who left every club and is on no list reaches the silent ending and gets the welcome", async () => {
    world.users.push({ id: "u1", name: "Ali", phoneNumber: `+${STRANGER}`, memberships: [{ orgId: "o1" }] });
    world.memberships.push({ id: "m1", userId: "u1", orgId: "o1", leftAt: new Date("2026-01-01"), guestMatchId: null });
    expect(await answer(dm())).toEqual({ ok: true, handled: "stranger-welcome" });
    expect(welcomeJobs()).toHaveLength(1);
  });

  it("with the pool's master switch off: nothing, exactly as before (review item 5)", async () => {
    world.poolOpen = false;
    expect(await answer(dm())).toEqual({ ok: true, ignored: "unknown-sender" });
    expect(welcomeJobs()).toEqual([]);
    expect(world.sent).toEqual([]);
  });
});

describe("no welcome for anyone MatchTime knows", () => {
  it("a User row never in any club (signed up on the web, mid setup) (review item 6)", async () => {
    world.users.push({ id: "u1", name: "Ali", phoneNumber: `+${STRANGER}`, memberships: [] });
    expect(await answer(dm())).toEqual({ ok: true, ignored: "no-open-survey" });
    expect(welcomeJobs()).toEqual([]);
  });

  it("a player list member in no club", async () => {
    world.users.push({ id: "u1", name: "Ali", phoneNumber: `+${STRANGER}`, memberships: [] });
    world.poolProfiles.push({ id: "p1", userId: "u1", status: "active" });
    const out = await answer(dm());
    // Nothing answered him (the silent ending), and still no welcome.
    expect(out).toEqual({ ok: true, ignored: "no-open-survey" });
    expect(welcomeJobs()).toEqual([]);
  });

  it("a club member", async () => {
    world.users.push({ id: "u1", name: "Ali", phoneNumber: `+${STRANGER}`, memberships: [{ orgId: "o1" }] });
    world.memberships.push({ id: "m1", userId: "u1", orgId: "o1", leftAt: null, guestMatchId: null });
    const out = await answer(dm());
    // Nothing answered him (the silent ending), and still no welcome.
    expect(out).toEqual({ ok: true, ignored: "no-open-survey" });
    expect(welcomeJobs()).toEqual([]);
  });

  it("a guest of a club", async () => {
    world.users.push({ id: "u1", name: "Ali", phoneNumber: `+${STRANGER}`, memberships: [{ orgId: "o1" }] });
    world.memberships.push({ id: "m1", userId: "u1", orgId: "o1", leftAt: null, guestMatchId: "match-1" });
    const out = await answer(dm());
    // Nothing answered him (the silent ending), and still no welcome.
    expect(out).toEqual({ ok: true, ignored: "no-open-survey" });
    expect(welcomeJobs()).toEqual([]);
  });
});
