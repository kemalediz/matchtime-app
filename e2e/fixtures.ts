/**
 * Shared Playwright fixtures + helpers for the MatchTime e2e suite.
 *
 * Auth strategy: magic-link tokens (signed with the TEST AUTH_SECRET —
 * see helpers/env.ts) establish a real NextAuth session by visiting
 * /r/<token>, exactly like a player tapping a WhatsApp link.
 *
 * DB access from specs goes through the pg-based TestDb (helpers/
 * test-db.ts); full reseeds shell out to the tsx seed (resetDb).
 */
import { piBotMentioned } from "./helpers/pi-mention";
import { execFileSync } from "node:child_process";
import { TSX_CLI } from "./helpers/node-cli";
import { test as base, expect, type Page, type APIRequestContext } from "@playwright/test";
import { signMagicLinkToken } from "@/lib/magic-link";
import { testDb, TestDb } from "./helpers/test-db";
import { E2E, REPO_ROOT } from "./helpers/env";
import { clearPipelineStubs } from "./helpers/stub";
import { withLegacyMonthlyReadings } from "./helpers/monthly-reader-legacy";
import { U } from "./helpers/constants";

export const test = base.extend<{ db: TestDb }>({
  // Vercel Web Analytics (src/components/web-analytics.tsx) loads
  // `/_vercel/insights/script.js` from the page's own origin in a
  // production build. On Vercel the edge serves that path; under
  // `next start` no route does, so the browser gets an HTML page back and
  // throws "Unexpected token '<'" running it as a script, which a spec
  // collecting `pageerror` reports as a failure (admin-players-nameless-
  // guest, 4 Dec 2026). `next dev` loads the debug script from the CDN
  // instead. Every context answers `/_vercel/**` with an empty script.
  context: async ({ context }, provide) => {
    await context.route("**/_vercel/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await provide(context);
  },
  // Every post to the group routes also answers the monthly reader's stub
  // with the old code's reading (`helpers/monthly-reader-legacy.ts`).
  request: async ({ request }, provide) => {
    await provide(withLegacyMonthlyReadings(request));
  },
  // (named "provide" rather than Playwright's conventional "use" so the
  // react-hooks lint rule doesn't mistake the fixture for a hook call;
  // browserName is destructured only because Playwright requires the
  // object-destructuring pattern for the first fixture argument)
  db: async ({ browserName }, provide) => {
    void browserName;
    await provide(testDb());
  },
});

export { expect, U };

/**
 * Wipe + reseed the ISOLATED test DB to the canonical fixture world, and
 * empty BOTH pipeline stub seams.
 *
 * The stubs are cleared here rather than in each spec's `afterEach`
 * because the two files are per-CHECKOUT and long-lived: a spec that
 * arms a route and then fails leaves that route armed for whatever runs
 * next, and the next spec would pass or fail against a world nobody
 * wrote. `resetDb` is already the "start from a known world" call every
 * spec file makes, and the routes and facts ARE part of that world now.
 */
export function resetDb(): void {
  execFileSync(process.execPath, [TSX_CLI, "e2e/helpers/seed-cli.ts"], {
    cwd: REPO_ROOT,
    stdio: "pipe",
    env: process.env,
  });
  clearPipelineStubs();
}

/** Mint a magic-link token for a seeded user (test AUTH_SECRET). */
export function mintToken(
  userId: string,
  opts: { nextPath?: string; matchId?: string; purpose?: "sign-in" | "rate-match"; ttlSeconds?: number; orgId?: string } = {},
): string {
  return signMagicLinkToken({
    userId,
    purpose: opts.purpose ?? "sign-in",
    ...(opts.matchId ? { matchId: opts.matchId } : {}),
    ...(opts.nextPath ? { nextPath: opts.nextPath } : {}),
    ...(opts.orgId ? { orgId: opts.orgId } : {}),
    ttlSeconds: opts.ttlSeconds ?? 60 * 60,
  });
}

/** The NextAuth session cookies (plain, and the https-only name). */
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"] as const;

/**
 * Sign the page's browser context in AS the given seeded user by driving
 * the real /r/<token> flow, and return only once the SERVER says this
 * browser is that user.
 *
 * Switching users in one context used to race (traced 4 Dec 2026 on the
 * production build): the /r page's SessionProvider asks
 * `/api/auth/session` with the OLD user's cookie while `signIn` posts the
 * magic link, and that endpoint re-issues the old user's session cookie
 * on every answer. When its answer lands after the callback's, the old
 * user's cookie overwrites the new one, and the page carries on as the
 * old user (mom-web: an admin page rendered for a player and redirected
 * home). So the old session cookie is dropped first, as a browser holding
 * no session would tap the link, and the helper waits for the session to
 * name `userId`, not for a URL or a timeout. Other cookies (the active
 * club) are kept, as before.
 */
export async function signInAs(page: Page, userId: string, nextPath?: string, opts: { orgId?: string } = {}): Promise<void> {
  const context = page.context();
  // Leave the app first, so the page that is still open sends nothing
  // more. Clearing the cookie with that page open was not enough
  // (billing-stripe, 4 Dec 2026: still the old user after the spec's own
  // clearCookies); the likely cause, not traced, is a session request from
  // that page answering after the clear.
  await page.goto("about:blank");
  for (const name of SESSION_COOKIES) await context.clearCookies({ name });
  const token = mintToken(userId, { nextPath, ...(opts.orgId ? { orgId: opts.orgId } : {}) });
  await page.goto(`/r/${token}`);
  await page.waitForURL((url) => !url.pathname.startsWith("/r/"), { timeout: 30_000 });
  await expect
    .poll(
      async () => {
        const res = await context.request.get("/api/auth/session");
        const body = (await res.json().catch(() => null)) as { user?: { id?: string } } | null;
        return body?.user?.id ?? null;
      },
      { message: `signed in as ${userId}`, timeout: 15_000 },
    )
    .toBe(userId);
}

export const asAdmin = (page: Page, nextPath?: string) => signInAs(page, U.admin, nextPath);
export const asPlayer = (page: Page, nextPath?: string) => signInAs(page, U.player, nextPath);
export const asCollector = (page: Page, nextPath?: string) => signInAs(page, U.collector, nextPath);

/** POST a batch to /api/whatsapp/analyze the way the Pi bot does. */
export async function postAnalyze(
  request: APIRequestContext,
  messages: Array<{
    waMessageId: string;
    body: string;
    authorPhone: string;
    authorName: string | null;
    /** Simulate an @Match Time tag (interaction-contract gate signal). */
    botMentioned?: boolean;
    /** Raw WhatsApp mention JIDs, exactly as the Pi forwards them. */
    mentions?: string[];
    /** Per-JID display names the Pi's contact lookup produced. UNVERIFIED
     *  — the route checks each against the org roster. */
    mentionNames?: Array<{ jid: string; name: string }>;
    /** The message's ORIGINAL WhatsApp send time, ISO. Defaults to now;
     *  set it to replay a copy that arrived late. */
    timestamp?: string;
    /** A WhatsApp reply: the quoted text, and whether it was MatchTime's
     *  own message (the Pi's signal, 2026-10-16). */
    quotedBody?: string;
    quotedFromMatchTime?: boolean;
    /** The quoted message's id (cross-club ask, S0). */
    quotedMessageId?: string;
  }>,
) {
  const res = await request.post("/api/whatsapp/analyze", {
    headers: { "x-api-key": E2E.WHATSAPP_API_KEY },
    data: {
      groupId: E2E.GROUP_ID,
      messages: messages.map((m) => {
        const botMentioned = piBotMentioned(m.body, m.botMentioned);
        return { ...m, ...(botMentioned !== undefined ? { botMentioned } : {}), timestamp: m.timestamp ?? new Date().toISOString() };
      }),
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}
