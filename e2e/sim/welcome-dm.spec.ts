/**
 * Group simulator: THE NEW PLAYER WELCOME DM (Kemal, approved 10 Dec 2026
 * 22:08). A player joins a club's players' group for the first time and
 * MatchTime DMs him once how the group works, one line per feature the
 * club has on.
 *
 * The REAL routes (group-join, sync-participants) on the isolated e2e
 * database. Nothing here reads a message, so no router or extractor runs:
 * no model calls of any kind. Every person and number is made up.
 */
import { test, expect, resetDb } from "../fixtures";
import { createGroup, nextSimPhone, type SimGroup } from "./group";
import { E2E } from "../helpers/env";
import { welcomeDmSendAfter } from "../../src/lib/welcome-dm-rules";
import type { APIRequestContext } from "@playwright/test";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  resetDb();
});

const HEADERS = { "x-api-key": E2E.WHATSAPP_API_KEY };

type Job = { text: string; sendAfter: Date | null };

async function join(request: APIRequestContext, g: SimGroup, phoneDigits: string, name?: string) {
  const res = await request.post("/api/whatsapp/group-join", {
    headers: HEADERS,
    data: { groupId: g.groupId, phones: [phoneDigits], ...(name ? { names: { [phoneDigits]: name } } : {}) },
  });
  expect(res.status(), await res.text()).toBe(200);
}

async function sweep(request: APIRequestContext, groupId: string, phones: string[]) {
  const res = await request.post("/api/whatsapp/sync-participants", { headers: HEADERS, data: { groupId, participants: phones.map((phone) => ({ phone })) } });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}

/** The welcome DMs queued to this number (the admins' join DMs never start with 👋). */
async function welcomes(g: SimGroup, phoneDigits: string): Promise<Job[]> {
  return g.db.all<Job>(`SELECT text, "sendAfter" FROM "BotJob" WHERE "orgId" = $1 AND kind = 'dm' AND phone = $2 AND text LIKE '👋 %' ORDER BY "createdAt"`, [
    g.orgId,
    phoneDigits,
  ]);
}

async function suttonLike(request: APIRequestContext, db: Parameters<typeof createGroup>[1], name: string) {
  const g = (await createGroup(request, db, { name })).attach(request);
  await db.run(`UPDATE "Activity" SET name = 'Tuesday 7-a-side', time = '21:30', "dayOfWeek" = 2 WHERE id = $1`, [g.activityId]);
  return g;
}

test("a brand-new number joins: one welcome, built from the club's settings, held only at night", async ({ request, db }) => {
  const g = await suttonLike(request, db, "Welcome Sim FC");
  const phone = nextSimPhone().replace(/^\+/, "");
  const before = new Date();
  await join(request, g, phone, "Liam Newman");

  const jobs = await welcomes(g, phone);
  expect(jobs).toHaveLength(1);
  const text = jobs[0].text;
  expect(text.split("\n")[0]).toBe(
    "👋 Welcome to *Welcome Sim FC*, Liam! I'm MatchTime and I help run the Tuesday 7-a-side at 21:30. Here's how it works:",
  );
  // The sim club's defaults: attendance, bench, teams, ratings and MoM, reminders on; no pay links.
  for (const line of ["✅ *Playing:*", "🪑 *Bench:*", "📋 *The list:*", "⚖️ *Teams:*", "⭐ *Ratings and Man of the Match:*", "👥 *Bringing a friend:*", "⏰ *Reminders:*"]) {
    expect(text).toContain(line);
  }
  expect(text).not.toContain("💷");
  expect(text).not.toMatch(/[–—]/);
  // 22:00 to 08:00 London: held until 08:00; otherwise at once.
  const expected = welcomeDmSendAfter(before);
  if (expected) expect(new Date(jobs[0].sendAfter!).toISOString()).toBe(expected.toISOString());
  else expect(jobs[0].sendAfter).toBeNull();
});

test("idempotent: the same join again, and a sweep that sees him, never repeat it", async ({ request, db }) => {
  const g = await suttonLike(request, db, "Repeat Sim FC");
  const phone = nextSimPhone().replace(/^\+/, "");
  await join(request, g, phone);
  await join(request, g, phone);
  await sweep(request, g.groupId, [phone]);
  expect(await welcomes(g, phone)).toHaveLength(1);
  // The opener without a name (no WhatsApp name known).
  expect((await welcomes(g, phone))[0].text).toMatch(/^👋 Welcome to \*Repeat Sim FC\*! /);
});

test("a member who left and rejoins gets no welcome; the organisers still hear he rejoined", async ({ request, db }) => {
  const g = await suttonLike(request, db, "Rejoin Sim FC");
  const pete = g.player("pete");
  await db.run(`UPDATE "Membership" SET "leftAt" = now() - interval '7 days' WHERE "orgId" = $1 AND "userId" = $2`, [g.orgId, pete.userId]);
  const phone = pete.phone!.replace(/^\+/, "");
  await join(request, g, phone);
  expect(await welcomes(g, phone)).toHaveLength(0);
  const adminDms = await db.all<{ text: string }>(`SELECT text FROM "BotJob" WHERE "orgId" = $1 AND kind = 'dm' AND text LIKE '%rejoined%'`, [g.orgId]);
  expect(adminDms.length).toBeGreaterThan(0);
});

test("a member MatchTime has never seen in the group (an accepted invitation, the web): his first join is welcomed once; a member already seen gets nothing", async ({ request, db }) => {
  const g = await suttonLike(request, db, "Never Seen Sim FC");
  // Liam's shape (Sutton FC, 11 Dec 2026): a full PLAYER member, no guest
  // marks, never sighted in the group, sent the link, not joined yet.
  const liam = g.player("pete");
  await db.run(
    `UPDATE "Membership" SET "leftAt" = NULL, "lastSeenInGroupAt" = NULL, "guestVia" = NULL, "guestMatchId" = NULL, "guestFromOrgId" = NULL WHERE "orgId" = $1 AND "userId" = $2`,
    [g.orgId, liam.userId],
  );
  const phone = liam.phone!.replace(/^\+/, "");
  await join(request, g, phone);
  expect(await welcomes(g, phone)).toHaveLength(1);
  const joinedDms = await db.all<{ text: string }>(`SELECT text FROM "BotJob" WHERE "orgId" = $1 AND kind = 'dm' AND text LIKE '%joined *Never Seen Sim FC*''s WhatsApp group%'`, [g.orgId]);
  expect(joinedDms.length).toBeGreaterThan(0);
  // The join stamped his sighting: the same event again is a repeat.
  await join(request, g, phone);
  expect(await welcomes(g, phone)).toHaveLength(1);

  // A member MatchTime has already seen in the group: no welcome, no organiser DM.
  const seen = g.player("dan");
  await db.run(`UPDATE "Membership" SET "leftAt" = NULL, "lastSeenInGroupAt" = now() - interval '3 days' WHERE "orgId" = $1 AND "userId" = $2`, [g.orgId, seen.userId]);
  const dmsBefore = (await db.all<{ n: number }>(`SELECT count(*)::int AS n FROM "BotJob" WHERE "orgId" = $1 AND kind = 'dm'`, [g.orgId]))[0].n;
  const seenPhone = seen.phone!.replace(/^\+/, "");
  await join(request, g, seenPhone);
  expect(await welcomes(g, seenPhone)).toHaveLength(0);
  const dmsAfter = (await db.all<{ n: number }>(`SELECT count(*)::int AS n FROM "BotJob" WHERE "orgId" = $1 AND kind = 'dm'`, [g.orgId]))[0].n;
  expect(dmsAfter).toBe(dmsBefore);
});

test("a join in a group that is not a club's players' group (the admin group): nothing", async ({ request, db }) => {
  const g = await suttonLike(request, db, "HQ Sim FC");
  const hq = `${g.groupId.replace("@g.us", "")}-hq@g.us`;
  await db.run(`UPDATE "Organisation" SET "adminGroupId" = $2 WHERE id = $1`, [g.orgId, hq]);
  const phone = nextSimPhone().replace(/^\+/, "");
  const res = await request.post("/api/whatsapp/group-join", { headers: HEADERS, data: { groupId: hq, phones: [phone] } });
  expect(await res.json()).toMatchObject({ ignored: "unknown-or-disabled-group" });
  expect(await welcomes(g, phone)).toHaveLength(0);
});

test("fewer features: ratings, Man of the Match and reminders off drop their lines", async ({ request, db }) => {
  const g = (await createGroup(request, db, { name: "Fewer Sim FC", features: { playerRating: false, momVoting: false, reminders: false } })).attach(request);
  const phone = nextSimPhone().replace(/^\+/, "");
  await join(request, g, phone);
  const text = (await welcomes(g, phone))[0].text;
  expect(text).toContain("✅ *Playing:*");
  expect(text).not.toContain("⭐");
  expect(text).not.toContain("⏰");
});

test("a Turkish club: the Turkish welcome", async ({ request, db }) => {
  const g = await suttonLike(request, db, "Türk Sim FC");
  await db.run(`UPDATE "Organisation" SET language = 'tr' WHERE id = $1`, [g.orgId]);
  const phone = nextSimPhone().replace(/^\+/, "");
  await join(request, g, phone, "Ali Yeni");
  expect((await welcomes(g, phone))[0].text).toMatch(/^👋 \*Türk Sim FC\* grubuna hoş geldin, Ali! Ben MatchTime, Tuesday 7-a-side maçını \(saat 21:30\)/);
});

test("the sweep: a club read in the last 7 days welcomes a missed join of someone MatchTime knows; never a first read, a stale read or a number it just created", async ({ request, db }) => {
  const g = await suttonLike(request, db, "Sweep Sim FC");
  // Someone MatchTime already knows, from another club.
  const other = await suttonLike(request, db, "Other Sim FC");
  const known = nextSimPhone().replace(/^\+/, "");
  await join(request, other, known, "Kai Known");

  // First read ever: everybody it imports was already in the group.
  const old = nextSimPhone().replace(/^\+/, "");
  const first = await sweep(request, g.groupId, [old]);
  expect(first.welcomed).toBe(0);
  expect(await welcomes(g, old)).toHaveLength(0);

  // Previous read 8 days ago: whoever turns up may have been there weeks.
  await db.run(`UPDATE "Organisation" SET "lastParticipantSweepAt" = now() - interval '8 days' WHERE id = $1`, [g.orgId]);
  const stale = await sweep(request, g.groupId, [old, known]);
  expect(stale.welcomed).toBe(0);
  expect(await welcomes(g, known)).toHaveLength(0);

  // A fresh read (the stale one above stamped the clock): a number never
  // seen before is created by the read and not welcomed.
  const brandNew = nextSimPhone().replace(/^\+/, "");
  const fresh = await sweep(request, g.groupId, [old, known, brandNew]);
  expect(fresh.welcomed).toBe(0);
  expect(await welcomes(g, brandNew)).toHaveLength(0);

  // A known person whose join event was missed, read within 7 days: welcomed.
  const known2 = nextSimPhone().replace(/^\+/, "");
  await join(request, other, known2, "Kim Known");
  const later = await sweep(request, g.groupId, [old, known, brandNew, known2]);
  expect(later.welcomed).toBe(1);
  expect(await welcomes(g, known2)).toHaveLength(1);
});
