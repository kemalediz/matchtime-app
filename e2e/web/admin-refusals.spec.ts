/**
 * Admin list pages: a refusal reaches the organiser in words (2026-12-04).
 *
 * A production build replaces the message of an error THROWN by a server
 * action with "An error occurred in the Server Components render". The
 * admin activities and block-booking pages used to toast `err.message`,
 * so a refused click showed that line. Their actions now RETURN the
 * refusals an organiser can meet (lib/action-result.ts) and the pages
 * toast the sentence. Web specs run against `next start`
 * (e2e/helpers/server-mode.ts), so this is the real production behaviour.
 *
 *   - Activities, "Generate match" twice: the second click reads "Match
 *     already exists for this date", and no second game is made
 *   - New block booking, a date range holding no game day: "No matches
 *     fall inside that date range"
 */
import type { Page } from "@playwright/test";
import { test, expect, asAdmin, resetDb } from "../fixtures";
import { ACTIVITY_ID } from "../helpers/constants";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  resetDb();
});

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
const genericToasts = (page: Page) => page.locator("[data-sonner-toast]").filter({ hasText: /Server Components render/ });

test("Generate match twice: the second click says the game already exists, and makes nothing", async ({ page, db }) => {
  const games = () => db.count(`SELECT COUNT(*) FROM "Match" WHERE "activityId" = $1`, [ACTIVITY_ID]);

  await asAdmin(page, "/admin/activities");
  await page.waitForURL("**/admin/activities");
  const generate = page.getByRole("button", { name: "Generate match" }).first();
  await expect(generate).toBeVisible({ timeout: 30_000 });

  const before = await games();
  await generate.click();
  // The first click either makes next week's game or, if the fixture's
  // own upcoming game already sits on that day, is refused the same way.
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: /Match generated for next week!|Match already exists for this date/ }).first(),
  ).toBeVisible({ timeout: 15_000 });
  const afterFirst = await games();
  expect(afterFirst - before).toBeLessThanOrEqual(1);

  await generate.click();
  await expect(toast(page, "Match already exists for this date")).toBeVisible({ timeout: 15_000 });
  await expect(genericToasts(page)).toHaveCount(0);
  expect(await games()).toBe(afterFirst);
});

test("New block booking over dates with no game day: the organiser reads why", async ({ page, db }) => {
  const activity = await db.one<{ dayOfWeek: number }>(`SELECT "dayOfWeek" FROM "Activity" WHERE id = $1`, [ACTIVITY_ID]);
  expect(activity).not.toBeNull();
  // A single day next year that is NOT the game's weekday.
  const day = new Date(Date.UTC(2027, 2, 1));
  while (day.getUTCDay() === activity!.dayOfWeek) day.setUTCDate(day.getUTCDate() + 1);
  const ymd = day.toISOString().slice(0, 10);

  await asAdmin(page, "/admin/block-bookings/new");
  await page.waitForURL("**/admin/block-bookings/new");
  const dates = page.locator('input[type="date"]');
  await expect(dates.first()).toBeVisible({ timeout: 30_000 });
  await dates.nth(0).fill(ymd);
  await dates.nth(1).fill(ymd);
  await page.getByRole("button", { name: /Preview dates/ }).click();

  await expect(toast(page, "No matches fall inside that date range")).toBeVisible({ timeout: 15_000 });
  await expect(genericToasts(page)).toHaveCount(0);
  expect(await db.count(`SELECT COUNT(*) FROM "BlockBooking"`)).toBe(0);
});
