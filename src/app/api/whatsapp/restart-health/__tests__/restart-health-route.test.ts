/**
 * GET /api/whatsapp/restart-health?since=<iso>: has the restarted bot
 * reported? The rule is in src/lib/__tests__/restart-window-rules.test.ts;
 * this pins auth, the `since` parameter and the reads. db is mocked.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "test-wa-key";
const dbMock = vi.hoisted(() => ({
  organisation: { findMany: vi.fn() },
  botHealth: { count: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));

import { GET } from "../route";

const ORIGINAL_KEY = process.env.WHATSAPP_API_KEY;
const SINCE = "2026-11-29T18:00:00Z";

function get(query: string, key: string | null = KEY) {
  const headers: Record<string, string> = {};
  if (key !== null) headers["x-api-key"] = key;
  return GET(new Request(`http://x/api/whatsapp/restart-health${query}`, { headers }));
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WHATSAPP_API_KEY = KEY;
  dbMock.organisation.findMany.mockResolvedValue([{ id: "o1" }, { id: "o2" }]);
  dbMock.botHealth.count.mockResolvedValue(0);
});
afterAll(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.WHATSAPP_API_KEY;
  else process.env.WHATSAPP_API_KEY = ORIGINAL_KEY;
});

describe("auth", () => {
  it("rejects a request with no key, and reads nothing", async () => {
    expect((await get(`?since=${SINCE}`, null)).status).toBe(401);
    expect(dbMock.organisation.findMany).not.toHaveBeenCalled();
    expect(dbMock.botHealth.count).not.toHaveBeenCalled();
  });

  it("rejects a wrong key", async () => {
    expect((await get(`?since=${SINCE}`, "nope")).status).toBe(401);
  });

  it("rejects every request when the server has no key configured", async () => {
    delete process.env.WHATSAPP_API_KEY;
    expect((await get(`?since=${SINCE}`, "")).status).toBe(401);
  });
});

describe("since", () => {
  it("is required", async () => {
    expect((await get("")).status).toBe(400);
  });

  it("must be a date", async () => {
    expect((await get("?since=yesterday")).status).toBe(400);
  });
});

describe("the answer", () => {
  it("is not healthy while no monitored club has a heartbeat from the new process", async () => {
    const res = await get(`?since=${SINCE}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ healthy: false, verified: true, expected: 2, reported: 0 });
  });

  it("is healthy once one has, and counts only the monitored clubs from processes started since", async () => {
    dbMock.botHealth.count.mockResolvedValue(1);
    expect(await (await get(`?since=${SINCE}`)).json()).toEqual({ healthy: true, verified: true, expected: 2, reported: 1 });
    expect(dbMock.botHealth.count).toHaveBeenCalledWith({
      where: { orgId: { in: ["o1", "o2"] }, processStartedAt: { gte: new Date(SINCE) } },
    });
  });

  it("reads the monitored clubs the way the bot-health cron does", async () => {
    await get(`?since=${SINCE}`);
    const where = dbMock.organisation.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ approvalStatus: "approved", whatsappBotEnabled: true, whatsappGroupId: { not: null }, dormantAt: null });
  });
});
