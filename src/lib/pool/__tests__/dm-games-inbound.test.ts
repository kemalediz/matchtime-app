/**
 * A PLAYER-LIST MEMBER'S OWN DM IN THE DM PIPELINE (T606, 14 Dec 2026):
 * the real `handleInboundDm` and the real pool reply path, the pool reader
 * stubbed. Adam (on the list, in no club, no offer) wrote "Can you sign me
 * up for this?" with a newsletter picture on 12 Dec and heard nothing. Now
 * his DM reaches the games near him, and a question gets an answer; a club
 * member's DM still carries on to his club.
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
  matches: [] as Row[],
  attendance: [] as Row[],
  poolOpen: true,
  qaPicks: [] as Array<string | null>,
}));

// The pool's master switch as the request resolves it (review item 5).
vi.mock("@/lib/pool/switch-env", () => ({
  poolEnvForApiRequest: async () => ({ ...process.env, MT_POOL_OPEN: world.poolOpen ? "1" : "0" }),
  poolEnvForRequest: async () => ({ ...process.env, MT_POOL_OPEN: world.poolOpen ? "1" : "0" }),
  resolvePoolEnv: async () => ({ ...process.env, MT_POOL_OPEN: world.poolOpen ? "1" : "0" }),
}));

// The scoped Q&A's club, recorded (the real pick: a booked guest's is his guest club).
vi.mock("@/lib/dm-qa", async (orig) => {
  const real = await orig<typeof import("@/lib/dm-qa")>();
  return {
    ...real,
    pickQaOrgAndQuote: async (...a: Parameters<typeof real.pickQaOrgAndQuote>) => {
      const r = await real.pickQaOrgAndQuote(...a);
      world.qaPicks.push(r.orgId);
      return r;
    },
  };
});

vi.mock("@/lib/db", () => {
  const matchWhere = (row: Row, where: Row | undefined): boolean =>
    !where ||
    Object.entries(where).every(([k, cond]) => {
      if (k === "OR") return (cond as Row[]).some((w) => matchWhere(row, w));
      if (k === "matchId_userId") return row.matchId === (cond as Row).matchId && row.userId === (cond as Row).userId;
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        const c = cond as Row;
        if ("not" in c && Object.keys(c).length === 1) return (row[k] ?? null) !== c.not;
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
    match: () => world.matches,
    attendance: () => world.attendance,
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

// The pool reader is stubbed (no model): it says what Adam's words meant.
// The games near him are `dm-games.ts`'s own tests; here only that his DM
// reaches them through the real pipeline and the real pool reply path.
const pool = vi.hoisted(() => ({ intent: "play", answerDmGames: vi.fn(async () => "pool-dm-games") }));
vi.mock("@/lib/pool/reply-reader", async (orig) => ({
  ...(await orig<typeof import("@/lib/pool/reply-reader")>()),
  readPoolReply: async () => ({ intent: pool.intent, confidence: 0.95, reasoning: "stub", pick: 0, details: { hours: [], notDays: [], formats: [], anyFormat: false, level: null, maxMiles: null } }),
}));
vi.mock("@/lib/pool/dm-games", async (orig) => ({ ...(await orig<typeof import("@/lib/pool/dm-games")>()), answerDmGames: pool.answerDmGames }));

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

const ENV_KEYS = ["AUTH_SECRET", "ANTHROPIC_API_KEY", "MATCHTIME_WA_NUMBER", "WA_CLOUD_NUMBER", "NEXTAUTH_URL", "SELF_JOIN_ENABLED"] as const;
let env: Record<string, string | undefined>;
beforeAll(() => {
  env = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.AUTH_SECRET = "test-secret-for-dm-games";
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
  for (const k of ["users", "memberships", "poolProfiles", "sent", "jobs", "modelCalls", "matches", "attendance", "qaPicks"] as const) world[k].length = 0;
  world.poolOpen = true;
  pool.intent = "play";
  pool.answerDmGames.mockClear();
});

const welcomeJobs = () => world.jobs.filter((j) => j.purpose === "stranger-welcome");

const ADAM = { id: "adam", name: "Adam", phoneNumber: `+${STRANGER}`, memberships: [] };
const adamOnTheList = () => {
  world.users.push(ADAM);
  world.poolProfiles.push({ id: "p-adam", userId: "adam", status: "active", language: "en", maxMiles: 1, user: { phoneNumber: `+${STRANGER}` }, availability: [], sports: [] });
};

describe("Adam's DM, on the list, in no club, holding no offer", () => {
  it("'Can you sign me up for this?' reaches the games near him (no longer silence)", async () => {
    adamOnTheList();
    expect(await answer(dm({ body: "Can you sign me up for this?" }))).toEqual({ ok: true, handled: "pool-dm-games" });
    expect(pool.answerDmGames).toHaveBeenCalledWith(expect.objectContaining({ userId: "adam", phone: STRANGER }));
    expect(welcomeJobs()).toEqual([]);
  });
  it("a question MatchTime can't answer gets what it can help with", async () => {
    adamOnTheList();
    pool.intent = "question";
    expect(await answer(dm({ body: "Do you have a women's team?" }))).toEqual({ ok: true, handled: "pool-dm-cant-help" });
    expect(String(world.jobs.at(-1)?.text)).toContain("Sorry, I can't help with that one here.");
    expect(pool.answerDmGames).not.toHaveBeenCalled();
  });
  it("a club member's DM is not answered by the pool: it carries on to his club", async () => {
    world.users.push({ ...ADAM, memberships: [{ orgId: "o1" }] });
    world.memberships.push({ id: "m1", userId: "adam", orgId: "o1", leftAt: null, guestMatchId: null });
    world.poolProfiles.push({ id: "p-adam", userId: "adam", status: "active", language: "en", maxMiles: 1, user: { phoneNumber: `+${STRANGER}` }, availability: [], sports: [] });
    expect(await answer(dm({ body: "any games?" }))).toEqual({ ok: true, ignored: "no-open-survey" });
    expect(pool.answerDmGames).not.toHaveBeenCalled();
  });
});

describe("review items 4 and 5: today's path is kept", () => {
  it("a booked guest (an organiser added him for a game to come): his question goes to his guest club's Q&A, never the new screens", async () => {
    adamOnTheList();
    world.memberships.push({ id: "g1", userId: "adam", orgId: "o1", leftAt: null, guestMatchId: "m-guest" });
    world.matches.push({ id: "m-guest", date: new Date(Date.now() + 86_400_000), status: "UPCOMING", isHistorical: false });
    world.attendance.push({ matchId: "m-guest", userId: "adam", status: "CONFIRMED" });
    for (const intent of ["question", "play"]) {
      pool.intent = intent;
      const out = await answer(dm({ body: "where do I park?" }));
      expect(String(out.handled ?? "")).not.toMatch(/^pool-dm/);
    }
    expect(pool.answerDmGames).not.toHaveBeenCalled();
    expect(world.jobs.filter((j) => j.purpose === "pool-reply")).toEqual([]);
    expect(welcomeJobs()).toEqual([]);
    // The scoped Q&A picked his guest club (`liveGuestGames`), as before T606.
    expect(world.qaPicks).toContain("o1");
  });

  it("the pool's master switch off: no games, no can't-help, no switched-off line, no welcome", async () => {
    world.poolOpen = false;
    adamOnTheList();
    for (const intent of ["play", "question"]) {
      pool.intent = intent;
      const out = await answer(dm({ body: "Can you sign me up for this?" }));
      expect(String(out.handled ?? "")).not.toMatch(/^pool-dm|stranger-welcome/);
    }
    world.poolProfiles[0].status = "stopped";
    expect(String((await answer(dm({ body: "any games?" }))).handled ?? "")).not.toMatch(/^pool-dm/);
    expect(pool.answerDmGames).not.toHaveBeenCalled();
    expect(world.jobs).toEqual([]);
  });
});
