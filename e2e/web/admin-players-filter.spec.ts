/**
 * /admin/players?player=<userId> (T589, Kemal, 11 Dec 2026).
 *
 * The organisers' "New player joined <club> on WhatsApp ... you can set
 * their name now: <link>" notice used to open the whole phones list. It
 * now opens the Players page with only the joiner's row, so the name is
 * typed straight in:
 *   - the short signed-in link (/r/<code>) lands on the page WITH the
 *     query string, signed in;
 *   - only that row shows, with "Showing 1 player. Show all"; the name box
 *     is ready to type in and saves as usual;
 *   - "Show all" brings back the whole list;
 *   - another club's player, or an unknown id, shows the whole list and
 *     never that other club's player.
 *
 * No model calls: the isolated e2e database, seeded here.
 */
import { test, expect, signInAs, resetDb, mintToken, U } from "../fixtures";
import { ORG_ID } from "../helpers/constants";

test.describe.configure({ mode: "serial" });

const NEWBIE = "e2e-pf-newbie";
const OTHER_CLUB = "e2e-pf-other-club";
const OUTSIDER = "e2e-pf-outsider";

test.beforeAll(async ({ db }) => {
  resetDb();
  // A number that just joined the group: a placeholder with no name and
  // the synthetic address group-join gives it, so this club may name him.
  await db.run(
    `INSERT INTO "User" (id,name,email,"phoneNumber",onboarded,"isActive","updatedAt") VALUES ($1,NULL,'wa-447700900981@placeholder.matchtime','+447700900981',false,true,now())`,
    [NEWBIE],
  );
  await db.run(`INSERT INTO "Membership" (id,"userId","orgId",role,"createdAt") VALUES ('e2e-pf-m1',$1,$2,'PLAYER',now())`, [NEWBIE, ORG_ID]);
  // A player of another club only.
  await db.run(
    `INSERT INTO "Organisation" (id,name,slug,"inviteCode","approvalStatus","createdAt","updatedAt") VALUES ($1,'Other Club',$1,$2,'approved',now(),now())`,
    [OTHER_CLUB, `${OTHER_CLUB}-invite`],
  );
  await db.run(
    `INSERT INTO "User" (id,name,email,"phoneNumber",onboarded,"isActive","updatedAt") VALUES ($1,'Otto Outsider',$2,'+447700900982',true,true,now())`,
    [OUTSIDER, `${OUTSIDER}@e2e-test.invalid`],
  );
  await db.run(`INSERT INTO "Membership" (id,"userId","orgId",role,"createdAt") VALUES ('e2e-pf-m2',$1,$2,'PLAYER',now())`, [OUTSIDER, OTHER_CLUB]);
});

test.afterAll(() => {
  resetDb();
});

const rows = (page: import("@playwright/test").Page) => page.locator('[data-testid^="player-row-"]');

test("the notice's short link opens the Players page on the new player's row; the name is typed straight in", async ({ page, db }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // The link exactly as the notice carries it: a short code for a
  // sign-in token whose page has a query string.
  const token = mintToken(U.admin, { nextPath: `/admin/players?player=${NEWBIE}`, orgId: ORG_ID });
  await db.run(`INSERT INTO "ShortLink" (code, token, "expiresAt", "createdAt") VALUES ('e2ePlayerF1', $1, $2::timestamp, now())`, [
    token,
    new Date(Date.now() + 3_600_000).toISOString(),
  ]);
  await page.context().clearCookies();
  await page.goto("/r/e2ePlayerF1");
  await page.waitForURL(`**/admin/players?player=${NEWBIE}`, { timeout: 30_000 });

  await expect(page.getByTestId("players-filter-one")).toContainText("Showing 1 player.", { timeout: 30_000 });
  await expect(rows(page)).toHaveCount(1);
  const row = page.getByTestId(`player-row-${NEWBIE}`);
  await expect(row).toBeVisible();
  const nameBox = row.getByTestId("player-name-input");
  await expect(nameBox).toBeFocused();
  await nameBox.fill("Nico Newbie");
  await nameBox.press("Enter");
  await expect
    .poll(async () => (await db.one<{ name: string | null }>(`SELECT name FROM "User" WHERE id = $1`, [NEWBIE]))?.name)
    .toBe("Nico Newbie");
  expect(errors).toEqual([]);
});

test("'Show all' brings back the whole list", async ({ page }) => {
  await signInAs(page, U.admin, `/admin/players?player=${NEWBIE}`);
  await expect(page.getByTestId("players-filter-one")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("players-filter-show-all").click();
  await page.waitForURL((url) => url.pathname === "/admin/players" && !url.search);
  await expect(page.getByTestId("players-filter-one")).toHaveCount(0);
  await expect(page.getByTestId(`player-row-${U.admin}`)).toBeVisible();
  expect(await rows(page).count()).toBeGreaterThan(1);
});

for (const [label, id] of [
  ["another club's player", OUTSIDER],
  ["an unknown id", "no-such-player"],
] as const) {
  test(`${label}: the whole list, never that player`, async ({ page }) => {
    await signInAs(page, U.admin, `/admin/players?player=${id}`);
    await expect(page.getByTestId(`player-row-${U.admin}`)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("players-filter-one")).toHaveCount(0);
    expect(await rows(page).count()).toBeGreaterThan(1);
    await expect(page.getByTestId(`player-row-${OUTSIDER}`)).toHaveCount(0);
    await expect(page.getByText("Otto Outsider")).toHaveCount(0);
  });
}
