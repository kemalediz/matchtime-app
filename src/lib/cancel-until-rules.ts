/**
 * NO GAMES UNTIL A DECLARED DATE: THE PURE RULES (2026-12-05).
 *
 * Monday night vets agreed a winter break on 30 Nov, and on 5 Dec Kemal had
 * to cancel 7 Dec and 14 Dec one message at a time, with 21 and 28 Dec still
 * on and January not made yet. Kemal: "create a functionality to cancel all
 * the matches until a certain declared date". `cancel-until.ts` does it with
 * the single cancel's own core; these are the rules it applies, so they are
 * tested without a database.
 *
 * Every day is a LONDON calendar day, "YYYY-MM-DD". The declared day is the
 * LAST day with no games, included: "until 11 January" calls off a game on
 * Monday 11 January too, and games resume with the first kickoff after it.
 * The same day sits on the Activity (`Activity.pausedUntil`, a DATE), where
 * the generator and a monthly club's list opening read it.
 */
import { formatLondon, londonDateTimeToUtc, nextLondonKickoff } from "./london-time";
import { readDayHint } from "./fee-waiver-rules";
import { monthKickoffs } from "./month-signup-rules";

/** A pause can be declared up to this many days ahead. */
export const MAX_PAUSE_DAYS = 366;

/** The record of a game a range called off: only those come back when the
 *  pause is lifted or shortened. Written in the cancel's own transaction
 *  (`cancelMatchById`'s `mark`), cleared by any restore. */
export const pauseCancelKey = (matchId: string): string => `cancel-until:${matchId}`;
export const PAUSE_CANCEL_KIND = "cancel-until";
/** A monthly list's paused kickoff, made CANCELLED when its month opened and
 *  so left out of the month's games: put back, it is counted in then. */
export const pauseUncountedKey = (matchId: string): string => `cancel-until-uncounted:${matchId}`;
export const PAUSE_UNCOUNTED_KIND = "cancel-until-uncounted";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Not played yet and not off: the statuses a range cancels. */
const ACTIVE = new Set(["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"]);

/** The London calendar day of an instant. */
export function londonDayKey(d: Date): string {
  return formatLondon(d, "yyyy-MM-dd");
}

/** A DATE column's day (Prisma gives UTC midnight), or null. */
export function dateKeyOf(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** The DATE column value for a day. */
export function dateFromKey(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

/** A day `n` days after (or before) another. */
export function addDaysKey(key: string, n: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export type UntilCheck = { ok: true; key: string } | { ok: false; error: "missing" | "bad" | "past" | "too-far" };

/**
 * The declared day, as the admin extractor wrote it ("YYYY-MM-DD"),
 * checked: missing (MatchTime asks which date), not a real day, already
 * gone, or more than `MAX_PAUSE_DAYS` ahead. Today counts.
 */
export function checkUntilDate(raw: string | null | undefined, now: Date): UntilCheck {
  const key = (raw ?? "").trim();
  if (!key) return { ok: false, error: "missing" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || dateKeyOf(new Date(`${key}T00:00:00Z`)) !== key) return { ok: false, error: "bad" };
  const today = londonDayKey(now);
  if (key < today) return { ok: false, error: "past" };
  if (key > addDaysKey(today, MAX_PAUSE_DAYS)) return { ok: false, error: "too-far" };
  return { ok: true, key };
}

/** A kickoff on or before the pause's last day: no match is made for it. */
export function isPausedKickoff(kickoff: Date, pausedUntil: string | null): boolean {
  return pausedUntil !== null && londonDayKey(kickoff) <= pausedUntil;
}

/** The pause's last day while it is still running (today or later), else null. */
export function activePause(pausedUntil: string | null, now: Date): string | null {
  return pausedUntil !== null && pausedUntil >= londonDayKey(now) ? pausedUntil : null;
}

/** The games a range cancels: still to come, not played or off, on or
 *  before the declared day, soonest first. */
export function matchesInRange<T extends { date: Date; status: string }>(all: readonly T[], now: Date, untilKey: string): T[] {
  return all
    .filter((m) => m.date.getTime() > now.getTime() && ACTIVE.has(m.status) && londonDayKey(m.date) <= untilKey)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** When games resume: the fixture's first kickoff after the declared day.
 *  Null when the fixture's time cannot be read. `dayOfWeek` 0 = Sunday. */
export function resumeKickoff(untilKey: string, dayOfWeek: number, time: string): Date | null {
  try {
    const k = nextLondonKickoff(londonDateTimeToUtc(untilKey, "12:00"), dayOfWeek, time);
    return Number.isNaN(k.getTime()) ? null : k;
  } catch {
    return null;
  }
}

export type LiftPlan = { kind: "lift"; next: string | null } | { kind: "unchanged"; current: string } | { kind: "no-pause" };

/**
 * Lifting a pause early ("we're back from 4 January", "the break is over"):
 * games are back from `backFrom` (null: now), so the pause ends the day
 * before, or is cleared when that day has already gone. A day back that is
 * after the pause already ends changes nothing: that would be a longer
 * break, which is a cancel.
 */
export function liftPlan(current: string | null, backFrom: string | null, now: Date): LiftPlan {
  const running = activePause(current, now);
  if (!running) return { kind: "no-pause" };
  if (backFrom === null) return { kind: "lift", next: null };
  const last = addDaysKey(backFrom, -1);
  if (last >= running) return { kind: "unchanged", current: running };
  return { kind: "lift", next: last < londonDayKey(now) ? null : last };
}

export interface FixtureActivity {
  id: string;
  name: string;
  dayOfWeek: number;
  time: string;
  venue: string;
  pausedUntil: string | null;
}

/** One weekly game: every active Activity on the same day at the same venue
 *  (two formats of one game), paused together. */
export interface Fixture {
  key: string;
  name: string;
  dayOfWeek: number;
  time: string;
  venue: string;
  activityIds: string[];
  /** The latest pause among its activities. */
  pausedUntil: string | null;
}

/** The club's weekly games, in the order their first activity is given. */
export function fixturesOf(activities: readonly FixtureActivity[]): Fixture[] {
  const out: Fixture[] = [];
  for (const a of activities) {
    const key = `${a.dayOfWeek}|${a.venue}`;
    const f = out.find((x) => x.key === key);
    if (!f) {
      out.push({ key, name: a.name, dayOfWeek: a.dayOfWeek, time: a.time, venue: a.venue, activityIds: [a.id], pausedUntil: a.pausedUntil });
      continue;
    }
    f.activityIds.push(a.id);
    if (a.pausedUntil !== null && (f.pausedUntil === null || a.pausedUntil > f.pausedUntil)) f.pausedUntil = a.pausedUntil;
  }
  return out;
}

export type FixturePick = { kind: "one"; fixture: Fixture } | { kind: "which"; options: Fixture[] } | { kind: "none" };

/**
 * Which weekly game a range is for. One: that one. Several: the one on the
 * weekday the words name (the admin extractor's `matchDay`, read by the
 * free places' own day reader), else MatchTime asks, never guessing.
 */
export function pickFixture(fixtures: readonly Fixture[], dayPhrase: string | null | undefined): FixturePick {
  if (fixtures.length === 0) return { kind: "none" };
  if (fixtures.length === 1) return { kind: "one", fixture: fixtures[0] };
  const hint = readDayHint(dayPhrase);
  if (hint?.kind === "weekday") {
    const on = fixtures.filter((f) => f.dayOfWeek === hint.dow % 7);
    if (on.length === 1) return { kind: "one", fixture: on[0] };
  }
  return { kind: "which", options: [...fixtures] };
}

/** Every kickoff of a London month on or before the pause: the month has
 *  no game (a monthly club opens no list for it). */
export function monthFullyPaused(monthStart: string, dayOfWeek: number, time: string, pausedUntil: string | null): boolean {
  if (pausedUntil === null) return false;
  const kickoffs = monthKickoffs(monthStart, dayOfWeek, time);
  return kickoffs.length > 0 && kickoffs.every((k) => isPausedKickoff(k, pausedUntil));
}
