/**
 * COUNT THE REQUESTS OF ONE SERVER ACTION, AND ONLY THAT ONE.
 *
 * Every server action a page calls is a POST to the page's own URL with a
 * `next-action` header carrying that action's id. A test that counts
 * "every POST with a `next-action` header" counts every feature on the
 * page: on /admin/settings the Go live banner's preview and the
 * learned-setup panel's reload broke each other's request counts the day
 * they met (PR #239). So a test names ITS action by what the action
 * answers, the id is learned from the first such answer, and from then on
 * only requests with that id are counted.
 *
 * Attach it BEFORE the page loads, wait for `known()` (the action has
 * answered once, so its id is known), then `reset()` and count from there.
 */
import type { Page, Request, Response } from "@playwright/test";

export interface ActionRequestCount {
  /** Requests of this action started since the last `reset()`. */
  count: () => number;
  /** Of those, the ones that have been ANSWERED in full. A request that
   *  has only started says nothing about what the page has taken in:
   *  wait for this before acting on "the load has happened". */
  done: () => number;
  /** The action has answered at least once: its id is known. */
  known: () => boolean;
  /** Count from now. */
  reset: () => void;
}

/**
 * THE PRODUCTION SERVER (`next start`), traced 4 Dec 2026. The browser
 * often ends a server action's request with `net::ERR_ABORTED` after its
 * answer has arrived and the page has used it (the result is on the
 * screen), and then Chromium keeps no copy of the answer:
 * `response.text()` fails with "Network.getResponseBody: No data found for
 * resource with given identifier", and no `requestfinished` comes. `next
 * dev` does not do this. So:
 *   - `keepActionAnswers(page)` fetches each action's answer itself, keeps
 *     a copy, and hands the browser the same status, headers and bytes;
 *   - `actionAnswer(res)` reads that copy (or the browser's, if there is
 *     no copy);
 *   - a request counts as answered when its answer arrived and the request
 *     then ended, finished or aborted.
 */
const kept = new WeakMap<Request, string>();
/** Playwright's words for a page, context or browser that has gone, and
 *  for the test's own teardown disposing an answer. */
const GONE = /has been closed|has been disposed|Test ended/i;

/** Keep a copy of every server action's answer on this page. Call before
 *  the page loads; only POSTs with a `next-action` header are touched.
 *  A spec's own `page.route` on the same URL must end in
 *  `route.fallback()`, not `route.continue()`, or it bypasses this. */
export async function keepActionAnswers(page: Page): Promise<void> {
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    let status: number;
    let headers: Record<string, string>;
    let body: Buffer;
    try {
      // No timeout of its own: a slow action is the test's to time out,
      // never turned into a network error here.
      const res = await route.fetch({ timeout: 0 });
      status = res.status();
      headers = res.headers();
      body = await res.body();
    } catch (err) {
      // Only when the test ended, or the page or context went away, with
      // this action in flight. Anything else is a real failure: rethrown.
      if (!page.isClosed() && !GONE.test(String(err))) throw err;
      await route.abort().catch(() => {});
      return;
    }
    kept.set(req, body.toString("utf8"));
    // The body is decoded and whole: drop what described the wire form.
    const wire = new Set(["content-encoding", "content-length", "transfer-encoding"]);
    const passed = Object.fromEntries(Object.entries(headers).filter(([k]) => !wire.has(k.toLowerCase())));
    await route.fulfill({ status, headers: passed, body }).catch(() => {});
  });
}

/** A server action's answer: the copy `keepActionAnswers` kept, else what
 *  the browser still has, else "". */
export async function actionAnswer(res: Response): Promise<string> {
  const copy = kept.get(res.request());
  if (copy !== undefined) return copy;
  return res.text().catch(() => "");
}

export function countRequestsOf(page: Page, answers: (body: string) => boolean): ActionRequestCount {
  const ids = new Set<string>();
  let sent: Array<{ id: string; req: Request }> = [];
  const isAction = (req: Request) => req.method() === "POST" && !!req.headers()["next-action"];
  const arrived = new Set<Request>();
  const finished = new Set<Request>();
  page.on("request", (req) => {
    const id = req.method() === "POST" ? req.headers()["next-action"] : undefined;
    if (id) sent.push({ id, req });
  });
  page.on("requestfinished", (req) => {
    if (isAction(req)) finished.add(req);
  });
  // Answered, then aborted by the page (see above): answered all the same.
  page.on("requestfailed", (req) => {
    if (isAction(req) && arrived.has(req)) finished.add(req);
  });
  page.on("response", async (res) => {
    const req = res.request();
    if (isAction(req)) arrived.add(req);
    const id = req.method() === "POST" ? req.headers()["next-action"] : undefined;
    if (!id || ids.has(id)) return;
    if (answers(await actionAnswer(res))) ids.add(id);
  });
  return {
    count: () => sent.filter((s) => ids.has(s.id)).length,
    done: () => sent.filter((s) => ids.has(s.id) && finished.has(s.req)).length,
    known: () => ids.size > 0,
    reset: () => {
      sent = [];
    },
  };
}
