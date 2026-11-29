/**
 * A MESSAGE BUFFERED BEFORE THE 17:00 POST IS IN THE 17:00 POST (Sutton FC,
 * Sun 29 Nov 2026).
 *
 * The real path, as the Pi log and the database show it:
 *   16:54  Recai ("Reci") writes "In". `enqueueForAnalysis` buffers it; no
 *          immediate flush (no tag, kickoff two days away), so it waits
 *          for the 10-minute flush timer, which ticks at :x2.
 *   17:00:55  the scheduler polls /api/whatsapp/due-posts; the server
 *          composes the 17:00 post from the attendance rows as they are
 *          (12 confirmed, "needs 2 more") and claims it; the Pi sends it.
 *   17:02:22  the timer flush sends "In" to the analyzer; Recai is
 *          CONFIRMED, 13 of 14. Too late for the post.
 *
 * Now the Pi tells the poll how many of the group's messages it holds
 * unanalysed; the server holds every group post while that is above zero
 * and says `analysisFirst`; the Pi flushes the group, waits for the
 * analysis to land, and polls again.
 *
 * Driven through the real `enqueueForAnalysis`, the real flush and the real
 * scheduler tick. Only the server is faked, by its contract: the analyze
 * endpoint confirms an "In", and the due-posts endpoint composes the post
 * from the confirmed list at the moment of the poll and holds it while the
 * Pi says messages are waiting (`src/lib/analysis-hold.ts`). No model call.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { InboundMessage } from "./driver.js";
import { makeWwebjsDriver, type WwebjsClientLike } from "./drivers/wwebjs.js";

const GROUP = "447525334985-1607872139@g.us";
const BOT_WID = "447700900999@c.us";
const MAX = 14;

// ── The fake server ─────────────────────────────────────────────────
let confirmed: string[] = [];
let claimed = false;
/** Whether the fake server honours the Pi's count (the new route) or ignores it (the old one). */
let serverHolds = true;
const polls: Array<number | undefined> = [];
const order: string[] = [];

const defaultAnalyze = async (p: { messages: Array<{ body: string; authorName: string | null }> }) => {
  for (const m of p.messages) {
    // The analyzer's verdict, faked: this test is about timing, not reading.
    if (m.body === "In" && m.authorName && !confirmed.includes(m.authorName)) confirmed.push(m.authorName);
  }
  order.push(`analyzed ${p.messages.map((m) => m.body).join(",")}`);
  return { results: [], nextKickoffMs: null };
};
const postAnalyzeFull = vi.fn(defaultAnalyze);

const getDuePosts = vi.fn(async (_groupId: string, pending?: number) => {
  polls.push(pending);
  if (claimed) return { instructions: [], waGroupId: GROUP, orgId: "org" };
  if (serverHolds && (pending ?? 0) > 0) {
    order.push("held");
    return { instructions: [], waGroupId: GROUP, orgId: "org", analysisFirst: true };
  }
  claimed = true;
  const need = MAX - confirmed.length;
  const text =
    `🗓 *Tuesday 7-a-side* needs *${need} more*. Say *IN* if you can play ⚽\n\n` +
    confirmed.map((n, i) => `${i + 1}. ${n}`).join("\n");
  order.push("composed");
  return {
    instructions: [{ kind: "group-message", key: "m:evening-update:2026-11-29", matchId: "m", text }],
    waGroupId: GROUP,
    orgId: "org",
  };
});

vi.mock("./api.js", () => ({
  postAnalyzeFull: (...a: unknown[]) => postAnalyzeFull(...(a as [never])),
  getDuePosts: (...a: unknown[]) => getDuePosts(...(a as [string, number?])),
  ackInstruction: vi.fn(async () => undefined),
  releaseInstruction: vi.fn(async () => undefined),
  getPlatformJobs: vi.fn(async () => null),
  reportPlatformJob: vi.fn(async () => undefined),
  postHeartbeat: vi.fn(async () => undefined),
}));

const { enqueueForAnalysis, _test_reset } = await import("./smart-analysis.js");
const { initScheduler, stopScheduler, ANALYSIS_FIRST_WAIT_MS } = await import("./scheduler.js");

const sent: string[] = [];
function client() {
  return {
    info: { wid: { _serialized: BOT_WID } },
    getContactById: async (jid: string) => (jid === BOT_WID ? { pushname: "Match Time", isMe: true } : { pushname: "", isMe: false }),
    getChatById: async () => ({ sendMessage: vi.fn(async () => ({})) }),
    sendMessage: vi.fn(async (_chat: string, text: string) => {
      sent.push(text);
      order.push("sent");
      return { id: { _serialized: `sent-${sent.length}` } };
    }),
  };
}
const asDriver = (c: unknown) => makeWwebjsDriver(c as unknown as WwebjsClientLike);

function recaisIn(): InboundMessage {
  return {
    from: GROUP,
    author: "447700900013@c.us",
    body: "In",
    timestamp: Math.floor(Date.parse("2026-11-29T16:54:00Z") / 1000),
    id: { _serialized: "false_447525334985-1607872139@g.us_AC91983C46278BDD1D9323CFD2B8B76A_28647566127204@lid" },
    mentionedIds: [],
    _data: { body: "In", notifyName: "Reci" },
    getContact: async () => ({ pushname: "Reci", isMe: false }),
  } as unknown as InboundMessage;
}

const TWELVE = ["Idris Yildiz", "Elvin", "Wasim", "Mustafa Cayir", "Kemal", "David", "Habib", "Saleem", "Elnur Mammadov", "Mojib", "Sait", "Başar"];

beforeEach(() => {
  _test_reset();
  confirmed = [...TWELVE];
  claimed = false;
  serverHolds = true;
  polls.length = 0;
  postAnalyzeFull.mockReset();
  postAnalyzeFull.mockImplementation(defaultAnalyze);
  order.length = 0;
  sent.length = 0;
  getDuePosts.mockClear();
});

afterEach(async () => {
  stopScheduler();
  // Let a tick that was waiting see the stop and finish, so the next test's
  // tick is not turned away as overlapping.
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1);
  else await new Promise((r) => setTimeout(r, 5));
  vi.useRealTimers();
});

describe("the 17:00 post with Recai's In still in the buffer", () => {
  it("lists 13 and asks for 1 more: the Pi flushes the group before the post is composed", async () => {
    const driver = asDriver(client());
    await enqueueForAnalysis(driver, recaisIn());
    expect(postAnalyzeFull, "an untagged In waits for the 10-minute batch").not.toHaveBeenCalled();

    initScheduler(driver, [{ groupId: GROUP, orgName: "Sutton Football Club" }]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));

    expect(sent[0]).toContain("needs *1 more*");
    expect(sent[0]).toContain("13. Reci");
    expect(order).toEqual(["held", "analyzed In", "composed", "sent"]);
    expect(polls, "the first poll says one message is waiting, the second none").toEqual([1, 0]);
  });

  it("nothing waiting: one poll, no flush, the post goes as before", async () => {
    const driver = asDriver(client());
    initScheduler(driver, [{ groupId: GROUP, orgName: "Sutton Football Club" }]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toContain("needs *2 more*");
    expect(polls).toEqual([0]);
    expect(postAnalyzeFull).not.toHaveBeenCalled();
  });

  it("an older server that ignores the count: the post goes as before (no flush asked)", async () => {
    serverHolds = false;
    const driver = asDriver(client());
    await enqueueForAnalysis(driver, recaisIn());
    initScheduler(driver, [{ groupId: GROUP, orgName: "Sutton Football Club" }]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(postAnalyzeFull).not.toHaveBeenCalled();
  });

  it("the analyzer is down: the In is put back, no longer counted, and the post still goes (fail open)", async () => {
    postAnalyzeFull.mockImplementationOnce(async () => {
      throw new Error("analyze 504");
    });
    const driver = asDriver(client());
    await enqueueForAnalysis(driver, recaisIn());
    initScheduler(driver, [{ groupId: GROUP, orgName: "Sutton Football Club" }]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toContain("needs *2 more*");
    expect(polls).toEqual([1, 0]);
  });
});

describe("review of #643: holding is bounded (M1, M3, L6)", () => {
  const SUTTON = { groupId: GROUP, orgName: "Sutton Football Club" };

  it("M1: a message that arrives during the flush does not hold the post again", async () => {
    const driver = asDriver(client());
    // Any flush after the first hangs: only the snapshot may be waited for.
    postAnalyzeFull.mockImplementation(() => new Promise(() => undefined));
    postAnalyzeFull.mockImplementationOnce(async (p) => {
      // Somebody writes while the analysis is running.
      await enqueueForAnalysis(driver, recaisIn2("haha"));
      for (const m of p.messages) if (m.body === "In" && m.authorName) confirmed.push(m.authorName);
      order.push("analyzed In");
      return { results: [], nextKickoffMs: null };
    });
    await enqueueForAnalysis(driver, recaisIn());
    initScheduler(driver, [SUTTON]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toContain("needs *1 more*");
    expect(polls, "the second poll counts only what was waiting at the first").toEqual([1, 0]);
  });

  it("M1 ceiling and M3: a slow analyzer and a chatty group still get the post out within about two minutes", async () => {
    vi.useFakeTimers();
    const driver = asDriver(client());
    // Every analysis takes 50 s: longer than the tick's wait, shorter than stale.
    postAnalyzeFull.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ results: [], nextKickoffMs: null }), 50_000)),
    );
    await enqueueForAnalysis(driver, recaisIn());
    const start = Date.now();
    initScheduler(driver, [SUTTON]);
    // A new message every 20 s, so something is always waiting.
    for (let t = 0; t < 180 && sent.length === 0; t += 5) {
      if (t % 20 === 0 && t > 0) await enqueueForAnalysis(driver, recaisIn2(`chat ${t}`));
      await vi.advanceTimersByTimeAsync(5_000);
    }
    expect(sent, "the post went out").toHaveLength(1);
    expect(Date.now() - start, "out within about two minutes").toBeLessThanOrEqual(130_000);
    expect(order.filter((o) => o === "held"), "held on two ticks, two polls each, then no more").toHaveLength(4);
    expect(polls, "the third tick polls with a forced zero").toHaveLength(5);
    expect(polls.at(-1)).toBe(0);
  });

  it("M3: one hung flush delays the tick by at most the wait, and the next club is still served", async () => {
    vi.useFakeTimers();
    const driver = asDriver(client());
    postAnalyzeFull.mockImplementation(() => new Promise(() => undefined));
    await enqueueForAnalysis(driver, recaisIn());
    const OTHER = "120363000000000001@g.us";
    initScheduler(driver, [SUTTON, { groupId: OTHER, orgName: "Other club" }]);
    await vi.advanceTimersByTimeAsync(ANALYSIS_FIRST_WAIT_MS - 1);
    expect(getDuePosts.mock.calls.some((c) => c[0] === OTHER)).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(getDuePosts.mock.calls.some((c) => c[0] === OTHER)).toBe(true);
  });

  it("L6: a stop during the wait ends the tick at once, with no second poll", async () => {
    vi.useFakeTimers();
    const driver = asDriver(client());
    postAnalyzeFull.mockImplementation(() => new Promise(() => undefined));
    await enqueueForAnalysis(driver, recaisIn());
    initScheduler(driver, [SUTTON]);
    await vi.advanceTimersByTimeAsync(10);
    expect(order).toEqual(["held"]);
    stopScheduler();
    await vi.advanceTimersByTimeAsync(10);
    expect(polls, "no re-poll after the stop").toEqual([1]);
  });
});

let extra = 0;
function recaisIn2(body: string): InboundMessage {
  extra += 1;
  return {
    ...(recaisIn() as unknown as Record<string, unknown>),
    body,
    id: { _serialized: `false_${GROUP}_EXTRA${extra}_28647566127204@lid` },
    _data: { body, notifyName: "Reci" },
  } as unknown as InboundMessage;
}
