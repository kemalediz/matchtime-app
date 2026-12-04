/**
 * Rate page (/matches/[matchId]/rate): a refusal reaches the player in
 * words (2026-12-04).
 *
 * A production build replaces the message of an error THROWN by a server
 * action with "An error occurred in the Server Components render". The
 * rate page used to toast `err.message`, so a refused submit showed that
 * line. `submitRatings` now RETURNS its refusals (lib/action-result.ts)
 * and the page toasts the sentence. Web specs run against `next start`
 * (e2e/helpers/server-mode.ts), so this is the real production behaviour.
 *
 * Each refusal is reached the way a player meets it: the rate page was
 * opened while rating was open, and the world changed before submit.
 *
 *   - the rating window closed: "Rating window has closed", nothing saved
 *   - the game is not completed after all: "Match not completed yet",
 *     nothing saved
 */
import type { Page } from "@playwright/test";
import { test, expect, signInAs, resetDb, U } from "../fixtures";
import { ACTIVITY_ID, MATCH, NAME } from "../helpers/constants";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  resetDb();
});

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
const genericToasts = (page: Page) => page.locator("[data-sonner-toast]").filter({ hasText: /Server Components render/ });

async function openRatePage(page: Page) {
  // Riley played the rate game and has rated nobody yet.
  await signInAs(page, U.rater, undefined);
  await page.goto(`/matches/${MATCH.rate}/rate`);
  await expect(page.getByRole("main").getByText(NAME.player).first()).toBeVisible({ timeout: 30_000 });
}

const ratingsByRiley = (db: { count: (sql: string, params?: unknown[]) => Promise<number> }) =>
  db.count(`SELECT COUNT(*) FROM "Rating" WHERE "matchId" = $1 AND "raterId" = $2`, [MATCH.rate, U.rater]);

test("the rating window closed while the page was open: the player reads why, nothing is saved", async ({ page, db }) => {
  const stored = await db.one<{ ratingWindowHours: number }>(`SELECT "ratingWindowHours" FROM "Activity" WHERE id = $1`, [ACTIVITY_ID]);
  await openRatePage(page);

  // The game was yesterday evening: a one-hour window is long gone.
  await db.run(`UPDATE "Activity" SET "ratingWindowHours" = 1 WHERE id = $1`, [ACTIVITY_ID]);
  try {
    await page.getByRole("button", { name: /submit/i }).click();
    await expect(toast(page, "Rating window has closed")).toBeVisible({ timeout: 15_000 });
    await expect(genericToasts(page)).toHaveCount(0);
    expect(await ratingsByRiley(db)).toBe(0);
  } finally {
    await db.run(`UPDATE "Activity" SET "ratingWindowHours" = $2 WHERE id = $1`, [ACTIVITY_ID, stored?.ratingWindowHours ?? 120]);
  }
});

test("the game turned out not completed while the page was open: the player reads why, nothing is saved", async ({ page, db }) => {
  await openRatePage(page);

  await db.run(`UPDATE "Match" SET status = 'TEAMS_PUBLISHED' WHERE id = $1`, [MATCH.rate]);
  try {
    await page.getByRole("button", { name: /submit/i }).click();
    await expect(toast(page, "Match not completed yet")).toBeVisible({ timeout: 15_000 });
    await expect(genericToasts(page)).toHaveCount(0);
    expect(await ratingsByRiley(db)).toBe(0);
  } finally {
    await db.run(`UPDATE "Match" SET status = 'COMPLETED' WHERE id = $1`, [MATCH.rate]);
  }
});
