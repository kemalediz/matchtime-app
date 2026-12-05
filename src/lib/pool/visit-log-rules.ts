/**
 * THE /play VISIT BREAKDOWN, the pure half (one row per beacon 2026-11-13;
 * daily totals only since 2026-11-16). No database, no clock of its own.
 * The I/O half is `visits.ts` (`recordPoolVisit`, `purgeOldPoolVisitDaily`).
 *
 * WHY. The funnel counters (`visit-rules.ts`) say how many opened and
 * started, per code and day, but not who the opens were: people, or link
 * scanners. So each open also adds one to a daily total broken down by a
 * few coarse categories: "PoolVisitDaily".
 *
 * AS LITTLE AS WILL DO (Kemal, 2026-11-16, two rounds of review). From 13
 * to 16 November each beacon left its own row, with the hour, its time on
 * screen, a browser family and a device class. At our traffic such a row
 * can be matched to the one person who signed up that day: on 13 November
 * the only fb2 sign-up was the only fb2 start, and its row said mobile
 * Safari, not in an app. What opened the page tells as much: a wheel or a
 * key comes first only from a computer, a phone's tap starts with
 * pointerdown. So a total is now only OPENS (starts are already in the
 * daily counters, and a start is the step just before a sign-up), per
 * bucket the counters use (a campaign code, "_direct" or "_referral") and
 * London day, split by whether it was an app's in-app browser and whether
 * it was a scanner, and a count. Never a browser family or device, what
 * opened the page, the hour, the time on screen, the IP address, the user
 * agent itself, the friend's code, a user id or a cookie. At very low
 * traffic a day's total can still coincide with a single sign-up. Exactly
 * 90 London days are kept, today included; the privacy policy says so.
 *
 * LOADS (2026-12-05). From 21 November dozens of live Facebook posts (codes
 * fb1, fb2, sng) recorded 0 opens. An open needs a person's tap, touch,
 * key or scroll, so a page that loaded and was left untouched was recorded
 * nowhere, and Vercel Analytics drops the query string. So the page also
 * says it LOADED, once per tab per link, and each load adds one to its own
 * total here, the "step" column ("opened" or "loaded"). A load is NEVER a
 * counter ("PoolCampaignVisit"), so opened, started, sent and confirmed,
 * the owner's codes page and every alert keep their meaning, and a total
 * with step "opened" still means opens only. The same categories, nothing
 * more. Loads are an UPPER BOUND on people: scanners that run script under
 * an ordinary browser user agent (funnel-open.ts) load the page unflagged.
 *
 * THE SERVER LOG (round 3 of #607) holds nothing per visit: no line for a
 * counted beacon, only one for a rejected one, its step (if it is one of
 * ours) and why (`poolBeaconRejectedLogLine`). Never the user agent, the
 * code, a friend's code or what opened the page. The beacon's trigger is
 * read only to tell a well-formed open from one that is not
 * (`readPoolPageBeacon`), never kept.
 *
 * Only `visits.ts` touches the table, to add and to delete
 * (`__tests__/visit-log-unlinked.test.ts`).
 *
 * Reading a user agent into a label is parsing a browser's own string, not
 * understanding people. The list is short on purpose.
 */
import { isLinkPreviewFetcher } from "../link-preview-fetchers";
import { poolVisitDay, readPoolPageStep, type PoolPageStep } from "./visit-rules";

// ── What the beacon may say ────────────────────────────────────────────

/** What showed a person was there and so sent "opened" (`app/play/funnel-open.ts`):
 *  a trusted pointerdown, touchstart, keydown, wheel or scroll, or a start
 *  before any of them. Since 2026-11-16 time on screen opens nothing: on
 *  15 November 2026 all 4 counted opens were scanners that waited exactly
 *  5000 ms. */
export const POOL_OPEN_TRIGGERS = ["pointer", "touch", "key", "wheel", "scroll", "before-start"] as const;
export type PoolOpenTrigger = (typeof POOL_OPEN_TRIGGERS)[number];

/** The steps the daily breakdown keeps (2026-12-05): an open, as since
 *  2026-11-16, and a load. Pinned to the table's CHECK by
 *  `schema-sql.test.ts`. */
export const POOL_VISIT_DAILY_STEPS = ["opened", "loaded"] as const;
export type PoolVisitDailyStep = (typeof POOL_VISIT_DAILY_STEPS)[number];

/** Every step the page may send: the two counted ones (`PoolPageStep`) and
 *  "loaded", which only the daily breakdown keeps. */
export type PoolBeaconStep = PoolPageStep | "loaded";

/** A well-formed beacon. `trigger` (an open's) is for validation only:
 *  nothing stores or logs it. */
export interface PoolPageBeacon {
  step: PoolBeaconStep;
  trigger: PoolOpenTrigger | null;
}

/** Why a beacon counted nothing, for the server log. "not-json" is the
 *  route's own: a body it could not read. */
export type PoolBeaconRejection = "not-json" | "server-step" | "unknown-step" | "no-trigger" | "unknown-trigger" | "time-on-screen";
/** The step a rejected beacon named, only when it is one of ours. */
export type PoolBeaconStepNamed = "opened" | "started" | "sent" | "confirmed" | "other";

export type PoolPageBeaconRead = { ok: true; beacon: PoolPageBeacon } | { ok: false; step: PoolBeaconStepNamed; reason: PoolBeaconRejection };

/**
 * The beacon a body is, or why it is not one the page sends (it then
 * counts nothing):
 *   opened   (or no step, as since 2026-11-04) only with a trigger the page
 *            sends, a person's tap, touch, key, wheel or scroll, or a start
 *            before them; no trigger, "visible-time" or anything else is
 *            not a well-formed open;
 *   started  unchanged: counted whatever it carries, no trigger kept;
 *   loaded   (2026-12-05) sent on load, before anyone touches the page:
 *            well formed whatever it carries, no trigger kept;
 *   "sent", "confirmed": the server's own steps; anything else: nobody's.
 */
export function readPoolPageBeacon(body: Record<string, unknown>): PoolPageBeaconRead {
  if (body.step === "loaded") return { ok: true, beacon: { step: "loaded", trigger: null } };
  const step = readPoolPageStep(body.step);
  if (step === "started") return { ok: true, beacon: { step, trigger: null } };
  if (step !== "opened") {
    const server = body.step === "sent" || body.step === "confirmed";
    return { ok: false, step: server ? (body.step as "sent" | "confirmed") : "other", reason: server ? "server-step" : "unknown-step" };
  }
  const t = body.trigger;
  if (typeof t === "string" && (POOL_OPEN_TRIGGERS as readonly string[]).includes(t)) return { ok: true, beacon: { step, trigger: t as PoolOpenTrigger } };
  const reason: PoolBeaconRejection = t === undefined || t === null ? "no-trigger" : t === "visible-time" ? "time-on-screen" : "unknown-trigger";
  return { ok: false, step: "opened", reason };
}

// ── The coarse label ───────────────────────────────────────────────────

export const POOL_IN_APPS = ["facebook", "instagram", "nextdoor", "whatsapp", "other", "none"] as const;

export interface PoolVisitLabel {
  /** An app's own browser, or "none". */
  inApp: (typeof POOL_IN_APPS)[number];
  /** A link preview fetcher or scripted browser (`isLinkPreviewFetcher`, the
   *  counters' own check): added to the breakdown, never counted. */
  scanner: boolean;
}

/** An app's own browser. Nextdoor's in-app user agent is not confirmed: it
 *  is matched on the name. WhatsApp opens links in the phone's browser, so
 *  its name is normally its preview fetcher (a scanner). */
function inAppOf(ua: string): PoolVisitLabel["inApp"] {
  if (/\bFBAN\/|\bFBAV\/|\bFB_IAB\//.test(ua)) return "facebook";
  if (/\bInstagram\b/.test(ua)) return "instagram";
  if (/nextdoor/i.test(ua)) return "nextdoor";
  if (/WhatsApp/i.test(ua)) return "whatsapp";
  // Some other app's web view: Android marks it "wv"; on an iPhone or iPad
  // it is WebKit without Safari's own token.
  if (/;\s*wv\)/.test(ua)) return "other";
  if (/\((iPhone|iPad|iPod)\b/.test(ua) && !/Safari\//.test(ua)) return "other";
  return "none";
}

/** The label a user agent is kept as: two fields. The user agent itself,
 *  its browser family and its device are never kept. */
export function poolVisitLabel(userAgent: string | null | undefined): PoolVisitLabel {
  const ua = (userAgent ?? "").trim();
  return { inApp: ua ? inAppOf(ua) : "none", scanner: isLinkPreviewFetcher(ua) };
}

// ── The daily total ────────────────────────────────────────────────────

/** The key of the daily total one open or load adds one to: every column
 *  of "PoolVisitDaily" but the count, and no other. */
export interface PoolVisitDailyKey extends PoolVisitLabel {
  code: string;
  /** The London day, "yyyy-MM-dd", as the funnel counters use. */
  day: string;
  /** An open or a load (2026-12-05): two totals, side by side. */
  step: PoolVisitDailyStep;
}

/** Opens and loads only: a start is counted by the daily counters and
 *  added to no breakdown. What opened the page is not part of it. */
export function poolVisitDailyKey(a: { code: string; now: Date; userAgent: string | null; step: PoolVisitDailyStep }): PoolVisitDailyKey {
  const label = poolVisitLabel(a.userAgent);
  return { code: a.code, day: poolVisitDay(a.now), step: a.step, inApp: label.inApp, scanner: label.scanner };
}

// ── The server log ─────────────────────────────────────────────────────

/** A beacon that counted nothing: its step, if it is one of ours, and why.
 *  The only per-beacon line there is, so a page or scanner sending the
 *  wrong thing can still be diagnosed.
 *   [pool-funnel] beacon rejected step=opened reason=time-on-screen */
export function poolBeaconRejectedLogLine(a: { step: PoolBeaconStepNamed; reason: PoolBeaconRejection }): string {
  return `[pool-funnel] beacon rejected step=${a.step} reason=${a.reason}`;
}

// ── Retention ──────────────────────────────────────────────────────────

/** Kemal, 2026-11-13, kept for the daily totals on 2026-11-16: the
 *  breakdown is kept 90 days, then deleted by the daily cron
 *  (`purgeOldPoolVisitDaily`). The privacy policy says so. The plain
 *  counters ("PoolCampaignVisit", no category) are not part of it. */
export const POOL_VISIT_RETENTION_DAYS = 90;

/** The oldest London day kept ("yyyy-MM-dd"); totals for any day before it
 *  are deleted. Exactly POOL_VISIT_RETENTION_DAYS (90) days are kept, today
 *  included (round 4 of #607): on 13 November the oldest kept is 16 August,
 *  and 15 August goes. Calendar arithmetic, so a clock change never shifts it. */
export function poolVisitPurgeBeforeDay(now: Date): string {
  const d = new Date(`${poolVisitDay(now)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (POOL_VISIT_RETENTION_DAYS - 1));
  return d.toISOString().slice(0, 10);
}
