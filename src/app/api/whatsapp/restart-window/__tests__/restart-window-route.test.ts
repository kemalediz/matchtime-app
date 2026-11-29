/**
 * GET /api/whatsapp/restart-window: may the Pi restart the bot now?
 * The rules are in src/lib/__tests__/restart-window-rules.test.ts; this
 * pins auth, the bounded read, and the answer's shape. db is mocked.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "test-wa-key";
const dbMock = vi.hoisted(() => ({ match: { findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db: dbMock }));

import { GET } from "../route";

const ORIGINAL_KEY = process.env.WHATSAPP_API_KEY;
const NOW = new Date("2026-11-29T18:00:00.000Z");

function get(key: string | null = KEY) {
  const headers: Record<string, string> = {};
  if (key !== null) headers["x-api-key"] = key;
  return GET(new Request("http://x/api/whatsapp/restart-window", { headers }));
}

const LIVE_ORG = {
  name: "Sutton FC",
  approvalStatus: "approved",
  dormantAt: null,
  billingStatus: "exempt",
  whatsappBotEnabled: true,
  whatsappGroupId: "120363000000000001@g.us",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.WHATSAPP_API_KEY = KEY;
  dbMock.match.findMany.mockResolvedValue([]);
});
afterAll(() => {
  vi.useRealTimers();
  if (ORIGINAL_KEY === undefined) delete process.env.WHATSAPP_API_KEY;
  else process.env.WHATSAPP_API_KEY = ORIGINAL_KEY;
});

describe("auth", () => {
  it("rejects a request with no key, and reads nothing", async () => {
    const res = await get(null);
    expect(res.status).toBe(401);
    expect(dbMock.match.findMany).not.toHaveBeenCalled();
  });

  it("rejects a wrong key", async () => {
    expect((await get("nope")).status).toBe(401);
    expect(dbMock.match.findMany).not.toHaveBeenCalled();
  });

  it("rejects every request when the server has no key configured", async () => {
    delete process.env.WHATSAPP_API_KEY;
    expect((await get("")).status).toBe(401);
  });
});

describe("the answer", () => {
  it("allows a restart with no match in the window", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ allowed: true, holds: [], now: NOW.toISOString() });
  });

  it("reads only kickoffs in [now - 1h, now + 2h], not cancelled", async () => {
    await get();
    const arg = dbMock.match.findMany.mock.calls[0][0];
    expect(arg.where.date).toEqual({ gte: new Date("2026-11-29T17:00:00.000Z"), lte: new Date("2026-11-29T20:00:00.000Z") });
    expect(arg.where.status).toEqual({ not: "CANCELLED" });
  });

  it("holds for a live club's match in the window", async () => {
    dbMock.match.findMany.mockResolvedValue([
      { status: "UPCOMING", date: new Date("2026-11-29T19:30:00.000Z"), activity: { org: LIVE_ORG } },
    ]);
    const body = await (await get()).json();
    expect(body.allowed).toBe(false);
    expect(body.holds).toEqual([{ org: "Sutton FC", kickoff: "2026-11-29T19:30:00.000Z", kickoffLondon: "Sun 29 Nov 19:30" }]);
  });

  it("does not hold for a test club's match in the window", async () => {
    dbMock.match.findMany.mockResolvedValue([
      { status: "UPCOMING", date: new Date("2026-11-29T19:30:00.000Z"), activity: { org: { ...LIVE_ORG, approvalStatus: "draft" } } },
    ]);
    expect((await (await get()).json()).allowed).toBe(true);
  });

  it("answers 500 (so the Pi holds) when the read fails", async () => {
    dbMock.match.findMany.mockRejectedValue(new Error("db down"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('"allowed":true');
  });
});
