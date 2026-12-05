/**
 * Opening ANOTHER user's magic link in a browser that is already signed
 * in, with nothing cleared first (4 Dec 2026).
 *
 * `signInAs` (fixtures.ts) drops the session cookie before it signs in, so
 * no other spec switches users the way a real browser does. This one does:
 * signed in as A, the page opens B's /r/<token>, and the session must end
 * as B, on the page and on the server. Both directions, several times, on
 * the production server (web specs run there by default). Before the fix
 * (src/lib/session-provider-start.ts) it failed in 3 runs of 5: the /r
 * page's SessionProvider asked for the session with A's cookie while B's
 * link signed in, and its late answer put A's cookie back.
 *
 * No model calls: the isolated e2e database.
 */
import type { Page } from "@playwright/test";
import { test, expect, mintToken, resetDb, signInAs, U } from "../fixtures";

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  resetDb();
});

test.afterAll(() => {
  resetDb();
});

async function sessionUser(page: Page): Promise<string | null> {
  const res = await page.context().request.get("/api/auth/session");
  const body = (await res.json().catch(() => null)) as { user?: { id?: string } } | null;
  return body?.user?.id ?? null;
}

const SWITCHES: Array<{ from: string; to: string; nextPath: string; landsOn: RegExp }> = [
  { from: U.player, to: U.admin, nextPath: "/admin/stats", landsOn: /\/admin\/stats$/ },
  { from: U.admin, to: U.player, nextPath: "/profile/stats", landsOn: /\/profile\/stats$/ },
];

for (let round = 1; round <= 3; round++) {
  for (const s of SWITCHES) {
    test(`round ${round}: signed in as ${s.from}, ${s.to}'s link signs the browser in as ${s.to}`, async ({ page }) => {
      await signInAs(page, s.from, "/");
      expect(await sessionUser(page)).toBe(s.from);

      // The other user's link, in the same page, the old session still in place.
      await page.goto(`/r/${mintToken(s.to, { nextPath: s.nextPath })}`);
      await page.waitForURL((url) => !url.pathname.startsWith("/r/"), { timeout: 30_000 });

      // The page lands where the link points (an admin page sent as the old
      // player would be redirected away), and the server agrees.
      await expect(page).toHaveURL(s.landsOn, { timeout: 15_000 });
      await expect.poll(() => sessionUser(page), { timeout: 10_000 }).toBe(s.to);
      // And it stays that way: no late answer puts the old user back. (Not
      // `networkidle`: /profile/stats keeps a request open.)
      await page.reload();
      await expect(page).toHaveURL(s.landsOn, { timeout: 15_000 });
      expect(await sessionUser(page)).toBe(s.to);
    });
  }
}

// The /r page starts the client session as "none" (session-provider-start.ts),
// so its exits that never sign in must give the real session back.
test("signed in, a link that is not valid shows the error card and the page loads the real session again", async ({ page }) => {
  await signInAs(page, U.admin, "/");
  const reloaded = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/session", { timeout: 15_000 });
  await page.goto("/r/this-is-not-a-real-token");
  await expect(page.getByTestId("link-invalid")).toBeVisible({ timeout: 15_000 });
  const body = (await (await reloaded).json()) as { user?: { id?: string } } | null;
  expect(body?.user?.id).toBe(U.admin);
  expect(await sessionUser(page)).toBe(U.admin);
});

test("signed in, an expired link goes to sign in with a full page load, and the session is untouched", async ({ page }) => {
  await signInAs(page, U.admin, "/");
  await page.goto(`/r/${mintToken(U.player, { nextPath: "/profile", ttlSeconds: -60 })}`);
  await page.waitForURL((url) => url.pathname === "/login", { timeout: 30_000 });
  await expect(page.getByTestId("login-link-expired")).toBeVisible();
  // The document itself is /login: a full load, not a client-side replace.
  expect(new URL(await page.evaluate(() => performance.getEntriesByType("navigation")[0].name)).pathname).toBe("/login");
  expect(await sessionUser(page)).toBe(U.admin);
});
