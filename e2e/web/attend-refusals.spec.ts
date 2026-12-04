/**
 * Match page "I'm in!" and "Drop out": a refusal reaches the player in
 * words (2026-12-04).
 *
 * A production build replaces the message of an error THROWN by a server
 * action with "An error occurred in the Server Components render". The
 * attend button used to toast `err.message`, so a refused tap showed that
 * line. `attendMatch` and `dropFromMatch` now RETURN their refusals
 * (lib/action-result.ts) and the button toasts the sentence. Web specs run
 * against `next start` (e2e/helpers/server-mode.ts), so this is the real
 * production behaviour.
 *
 * Each refusal is reached the way a player meets it: the page was opened
 * while the tap would have worked, and the world changed before the tap
 * (the page's own pre-checks would otherwise hide the button).
 *
 *   - I'm in, while an earlier game is still not completed: the
 *     "Previous match ... hasn't been completed yet" sentence, nothing
 *     written
 *   - Drop out, after the player was already taken off the list: "Not
 *     attending this match"
 */
import type { Page } from "@playwright/test";
import { test, expect, signInAs, resetDb, U } from "../fixtures";
import { MATCH, ORG_ID } from "../helpers/constants";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  resetDb();
});

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
const genericToasts = (page: Page) => page.locator("[data-sonner-toast]").filter({ hasText: /Server Components render/ });

test("I'm in while the previous game is not completed: the player reads why, and nothing is written", async ({ page, db }) => {
  // Riley is a member seen in the group, and not on the upcoming game.
  await db.run(`UPDATE "Membership" SET "lastSeenInGroupAt" = NOW() WHERE "userId" = $1 AND "orgId" = $2`, [U.rater, ORG_ID]);

  await signInAs(page, U.rater, `/matches/${MATCH.upcoming}`);
  await page.waitForURL(`**/matches/${MATCH.upcoming}`);
  const imIn = page.getByRole("button", { name: "I'm in!" });
  await expect(imIn).toBeVisible({ timeout: 30_000 });

  // While the page is open, yesterday's game is found not completed yet.
  await db.run(`UPDATE "Match" SET status = 'UPCOMING' WHERE id = $1`, [MATCH.rate]);
  try {
    await imIn.click();
    await expect(toast(page, /Previous match \(\d{4}-\d{2}-\d{2}\) hasn't been completed yet/)).toBeVisible({ timeout: 15_000 });
    await expect(genericToasts(page)).toHaveCount(0);
    expect(
      await db.count(`SELECT COUNT(*) FROM "Attendance" WHERE "matchId" = $1 AND "userId" = $2`, [MATCH.upcoming, U.rater]),
    ).toBe(0);
  } finally {
    await db.run(`UPDATE "Match" SET status = 'COMPLETED' WHERE id = $1`, [MATCH.rate]);
  }
});

test("Drop out after being taken off the list: the player reads 'Not attending this match'", async ({ page, db }) => {
  // Tom is confirmed on the upcoming game, so the page offers Drop out.
  await signInAs(page, U.third, `/matches/${MATCH.upcoming}`);
  await page.waitForURL(`**/matches/${MATCH.upcoming}`);
  const drop = page.getByRole("button", { name: "Drop out" });
  await expect(drop).toBeVisible({ timeout: 30_000 });

  // While the page is open, he is taken off the list.
  await db.run(`DELETE FROM "Attendance" WHERE "matchId" = $1 AND "userId" = $2`, [MATCH.upcoming, U.third]);

  await drop.click();
  await page.getByRole("button", { name: "Yes, drop out" }).click();
  await expect(toast(page, "Not attending this match")).toBeVisible({ timeout: 15_000 });
  await expect(genericToasts(page)).toHaveCount(0);
});
