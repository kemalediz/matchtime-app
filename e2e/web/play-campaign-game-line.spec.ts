/**
 * /play from a Facebook post (2026-11-11): the headline is "Join the free
 * local player list" for everyone, and a link with ?src=fb, fb1 or fb2
 * names the game its post sells (Sutton FC's next upcoming match) at the
 * top, while that game has a place. A Nextdoor link (?src=nd) does the same
 * (2026-11-13), and under the line Sutton FC's offer reads "First game free
 * for new players". Another code, or a full game, shows neither. The club is made in the test database with Sutton FC's id, since
 * the codes are mapped to that id in code (`campaign-game-line.ts`).
 *
 * Review fixes (2026-11-15): a code names the game only while its
 * PoolCampaign row is live, so the seed makes fb, fb1, fb2 and nd live
 * campaigns and a switched-off code shows nothing; this week's game is
 * still named once its teams are made; and while sign-ups are paused
 * (the page's MT_TEST_MODE cookie, `flags-page.ts`) neither shows.
 *
 * The pool switch (2026-11-16): the game is named only while an ask could
 * go out for the club, so Sutton FC has its pool flag on and every test
 * opens the platform switch with the pool's existing test cookie
 * (`mt-test-pool-open`, honoured only under MT_TEST_MODE=1); two cases turn
 * each half off.
 * No model anywhere: $0.
 */
import type { Page } from "@playwright/test";
import { test, expect, resetDb } from "../fixtures";
import { U } from "../helpers/constants";
import { E2E_BASE_URL } from "../helpers/env";
import { POOL_SIGNUP_PAUSED_TEST_COOKIE } from "@/lib/pool/flags";
import { POOL_OPEN_TEST_COOKIE } from "@/lib/pool/flags-request";
import type { TestDb } from "../helpers/test-db";
import { poolPageCopy } from "@/lib/pool/page-copy";
import { campaignGameClub, campaignGameLine } from "@/lib/pool/campaign-game-line";
import { campaignGameCard } from "@/lib/pool/campaign-game-card";
import { gameShareCode } from "@/lib/pool/game-share-code";
import { poolLinkPreviewCopy } from "@/lib/i18n/pool-link-preview";

const EN = poolPageCopy("en");
const SUTTON = campaignGameClub("fb1")!;
const MATCH_ID = "e2e-fb-sutton-match";

test.use({ locale: "en-GB" });
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ page }) => {
  await resetDb();
  await page.context().addCookies([{ name: POOL_OPEN_TEST_COOKIE, value: "1", url: E2E_BASE_URL }]);
});
test.afterAll(() => resetDb());

const GAME_CODES = ["fb", "fb1", "fb2", "nd"] as const;

/** Sutton FC (its pool flag on) with one match three days out, 7-a-side
 *  (upcoming unless `status` says otherwise), and fb, fb1, fb2 and nd as
 *  live campaigns. */
async function seedSutton(db: TestDb, o: { status?: "UPCOMING" | "TEAMS_GENERATED" } = {}): Promise<Date> {
  for (const code of GAME_CODES) {
    await db.run(
      `INSERT INTO "PoolCampaign" (code, source, label, active) VALUES ($1, $2, 'Game line e2e', true) ON CONFLICT (code) DO UPDATE SET active = true`,
      [code, code === "nd" ? "nextdoor" : "facebook"],
    );
  }
  const date = new Date(Date.now() + 3 * 24 * 3600_000);
  date.setUTCSeconds(0, 0);
  await db.run(`INSERT INTO "Organisation" (id, name, slug, "inviteCode", "featurePlayerPool", "updatedAt") VALUES ($1, 'Sutton Football Club', 'e2e-sutton-fc', 'e2e-sutton-invite', true, now())`, [SUTTON.orgId]);
  await db.run(
    `INSERT INTO "Sport" (id, "orgId", name, "playersPerTeam", positions, "teamLabels", "updatedAt") VALUES ('e2e-sutton-sport', $1, 'Football 7-a-side', 7, ARRAY['GK','DEF','MID','FWD'], ARRAY['Red','Yellow'], now())`,
    [SUTTON.orgId],
  );
  await db.run(
    `INSERT INTO "Activity" (id, "orgId", "sportId", name, "dayOfWeek", time, venue, "updatedAt") VALUES ('e2e-sutton-activity', $1, 'e2e-sutton-sport', 'Tuesday 7-a-side', 2, '21:30', 'Goals North Cheam', now())`,
    [SUTTON.orgId],
  );
  await db.run(
    `INSERT INTO "Match" (id, "activityId", date, "maxPlayers", status, "attendanceDeadline", "updatedAt") VALUES ($1, 'e2e-sutton-activity', $2, 14, $3::"MatchStatus", $4, now())`,
    [MATCH_ID, date, o.status ?? "UPCOMING", new Date(date.getTime() - 5 * 3600_000)],
  );
  return date;
}

const line = (page: Page) => page.getByTestId("pool-game-line");
const offer = (page: Page) => page.getByTestId("pool-game-offer");
const expectedLine = (date: Date) =>
  campaignGameLine({ code: "fb1", match: { date, maxPlayers: 14, venue: "Goals North Cheam", placesOpen: 14 }, now: new Date(), lang: "en" })!;

test("the headline is the free local player list", async ({ page }) => {
  await page.goto("/play");
  await expect(page.getByRole("heading", { level: 1, name: "Join the free local player list" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
});

test("a Facebook link names Sutton FC's next game; another code does not", async ({ page, db }) => {
  const date = await seedSutton(db);
  const expected = campaignGameLine({ code: "fb1", match: { date, maxPlayers: 14, venue: "Goals North Cheam", placesOpen: 14 }, now: new Date(), lang: "en" })!;
  expect(expected).toMatch(/^\w+day 7-a-side in Sutton: \w{3} \d{1,2} \w{3}, \d{1,2}(:\d{2})?[ap]m, Goals North Cheam$/);

  for (const src of ["fb", "fb1", "fb2", "nd"]) {
    await page.goto(`/play?src=${src}`);
    await expect(page.getByRole("heading", { level: 1, name: EN.signup.heading })).toBeVisible();
    await expect(line(page)).toHaveText(expected);
    await expect(offer(page)).toHaveText("First game free for new players");
  }

  for (const src of ["fb3", "os", "lf", "site-hero"]) {
    await page.goto(`/play?src=${src}`);
    await expect(page.getByRole("heading", { level: 1, name: EN.signup.heading })).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await expect(offer(page)).toHaveCount(0);
  }
});

test("no link code: no game line and no offer, even with a game", async ({ page, db }) => {
  await seedSutton(db);
  await page.goto("/play");
  await expect(page.getByRole("heading", { level: 1, name: EN.signup.heading })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
});

test("a full game: no line and no offer, from Facebook or Nextdoor", async ({ page, db }) => {
  const date = await seedSutton(db);
  // The campaigns are live and the game is named while it has a place, so
  // what takes the line away below is the game filling, nothing else.
  await page.goto("/play?src=fb1");
  await expect(line(page)).toHaveText(expectedLine(date));
  await db.run(`UPDATE "Match" SET "maxPlayers" = 2 WHERE id = $1`, [MATCH_ID]);
  await db.run(
    `INSERT INTO "Attendance" (id, "matchId", "userId", status, position, "updatedAt") VALUES ('e2e-fb-att-1', $1, $2, 'CONFIRMED', 1, now()), ('e2e-fb-att-2', $1, $3, 'CONFIRMED', 2, now())`,
    [MATCH_ID, U.admin, U.player],
  );
  for (const src of ["fb1", "nd"]) {
    await page.goto(`/play?src=${src}`);
    await expect(page.getByRole("heading", { level: 1, name: EN.signup.heading })).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await expect(offer(page)).toHaveCount(0);
  }
});

test("a code whose campaign is switched off: no line and no offer", async ({ page, db }) => {
  const date = await seedSutton(db);
  await db.run(`UPDATE "PoolCampaign" SET active = false WHERE code = 'fb2'`);
  await page.goto("/play?src=fb2");
  await expect(page.getByRole("heading", { level: 1, name: EN.signup.heading })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
  // The other codes, still live, name the game.
  await page.goto("/play?src=fb1");
  await expect(line(page)).toHaveText(expectedLine(date));
});

test("this week's game with its teams made is still the one named", async ({ page, db }) => {
  const date = await seedSutton(db, { status: "TEAMS_GENERATED" });
  await page.goto("/play?src=nd");
  await expect(line(page)).toHaveText(expectedLine(date));
  await expect(offer(page)).toHaveText("First game free for new players");
});

test("sign-ups paused: the paused note, and no line and no offer", async ({ page, db }) => {
  await seedSutton(db);
  await page.context().addCookies([{ name: POOL_SIGNUP_PAUSED_TEST_COOKIE, value: "1", url: E2E_BASE_URL }]);
  for (const src of ["fb1", "nd"]) {
    await page.goto(`/play?src=${src}`);
    await expect(page.getByText(EN.signup.pausedNote)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await expect(offer(page)).toHaveCount(0);
  }
});

test("the platform pool switch off: no line and no offer, and the early-list note", async ({ page, db }) => {
  await seedSutton(db);
  await page.context().addCookies([{ name: POOL_OPEN_TEST_COOKIE, value: "0", url: E2E_BASE_URL }]);
  for (const src of ["fb1", "nd"]) {
    await page.goto(`/play?src=${src}`);
    await expect(page.getByText(EN.signup.earlyShort)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await expect(offer(page)).toHaveCount(0);
  }
});

test("the club's own pool flag off: no line and no offer", async ({ page, db }) => {
  const date = await seedSutton(db);
  // Named while the club's pool is on, so the flag is what takes it away.
  await page.goto("/play?src=fb1");
  await expect(line(page)).toHaveText(expectedLine(date));
  await db.run(`UPDATE "Organisation" SET "featurePlayerPool" = false WHERE id = $1`, [SUTTON.orgId]);
  await page.goto("/play?src=fb1");
  await expect(page.getByRole("heading", { level: 1, name: EN.signup.heading })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
});

const FACEBOOK = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";

/** The HTML head's meta tags, as a link preview fetcher (Facebook) reads them, with the test's cookies. */
async function headTags(page: Page, path: string): Promise<Map<string, string>> {
  const res = await page.request.get(path, { headers: { "user-agent": FACEBOOK } });
  expect(res.status()).toBe(200);
  const html = await res.text();
  const head = html.slice(0, html.indexOf("</head>"));
  const tags = new Map<string, string>();
  for (const m of head.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/g)) tags.set(m[1], m[2].replace(/&#x27;/g, "'").replace(/&amp;/g, "&"));
  return tags;
}

test.describe("a post about one game (?g=, 2026-11-29): the link preview names it", () => {
  const G = gameShareCode(MATCH_ID);
  const cardFor = (date: Date) =>
    campaignGameCard({
      club: SUTTON,
      gameCode: G,
      next: { id: MATCH_ID, status: "UPCOMING", date, maxPlayers: 14, venue: "Goals North Cheam", placesOpen: 14, feePerPlayer: null },
      now: new Date(),
      lang: "en",
    })!;

  test("the game's title, description and picture; og:url keeps src and g; the page and its form as before", async ({ page, db }) => {
    const date = await seedSutton(db);
    const card = cardFor(date);
    expect(card.title).toMatch(/^\w+day 7-a-side in Sutton, first game free$/);
    const t = await headTags(page, `/play?src=fb1&g=${G}`);
    expect(t.get("og:title")).toBe(card.title);
    expect(t.get("og:description")).toBe(card.description);
    expect(t.get("og:description")).toContain("14 places open.");
    expect(t.get("og:url")).toMatch(new RegExp(`/play\\?src=fb1&g=${G}$`));
    expect(t.get("twitter:title")).toBe(card.title);
    expect(t.get("og:image:alt")).toBe(card.imageAlt);
    const img = new URL(t.get("og:image")!);
    expect(`${img.pathname}${img.search}`).toBe(`/play/game-image?src=fb1&g=${G}`);
    const res = await page.request.get(`${img.pathname}${img.search}`, { headers: { "user-agent": FACEBOOK }, maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/png");
    expect(res.headers()["cache-control"]).toBe("public, max-age=300, s-maxage=300");

    // The page itself: the game line and the form, as without g.
    await page.goto(`/play?src=fb1&g=${G}`);
    await expect(line(page)).toHaveText(expectedLine(date));
    await expect(page.getByRole("heading", { level: 1, name: EN.signup.heading })).toBeVisible();
  });

  test("a cancelled game, an unknown g, or no g: the generic card, never a stale game", async ({ page, db }) => {
    await seedSutton(db);
    const generic = poolLinkPreviewCopy("en");
    for (const path of ["/play?src=fb1&g=00000000", "/play?src=fb1", `/play?g=${G}`]) {
      const t = await headTags(page, path);
      expect(t.get("og:title"), path).toBe(generic.title);
      expect(t.get("og:image") ?? "", path).not.toContain("game-image");
    }
    await db.run(`UPDATE "Match" SET status = 'CANCELLED' WHERE id = $1`, [MATCH_ID]);
    expect((await headTags(page, `/play?src=fb1&g=${G}`)).get("og:title")).toBe(generic.title);
  });
});
