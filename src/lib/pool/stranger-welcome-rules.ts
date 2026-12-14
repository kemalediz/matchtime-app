/**
 * A STRANGER'S DM GETS ONE WELCOME (Kemal, 14 Dec 2026, T606 part B): the
 * pure rules behind `stranger-welcome.ts`. No database, no model, no clock
 * of its own: facts in, decisions out.
 *
 *   - Who may be answered at all: a person's own number, as digits. Never a
 *     group, a status broadcast, a newsletter or channel, any other JID, a
 *     sender with no usable phone (an @lid nobody resolved), a "phone" that
 *     is really his LID, or MatchTime's own numbers. Two different numbers
 *     on one envelope: unsure who he is, so nobody (review item 6).
 *   - Who is a stranger: no live club membership of any kind (ordinary or
 *     guest), no player list profile in any status and no pending sign-up
 *     for his number, no web sign-up code ever asked for his number, no
 *     User row that was never in a club (mid sign-up or setup on the web),
 *     no club connect or setup under way as organiser, and his LID not
 *     known from one. Decided on those facts alone, whatever he wrote (no
 *     classification). When unsure, silence (review item 6).
 *   - The language: Turkish for a +90 number, else English. A stranger has
 *     no club or profile language to go by.
 *   - At most one welcome per number per ROLLING 7 days. Each welcome
 *     claims a SentNotification key "stranger-welcome:<digits>:<n>", n
 *     counting up. The newest row's `createdAt` decides: under 7 days old,
 *     nothing; else the NEXT n. Two racing requests read the same newest
 *     row and claim the same next key, so the unique key lets one through.
 */
import { normaliseLang, type Lang } from "../i18n/lang";
import { poolStrangerCopy } from "../i18n/pool-stranger";
import { e164Digits } from "../phone";
import { lidDigits } from "../connect-dm-rules";

export const STRANGER_WELCOME_KIND = "stranger-welcome";
export const STRANGER_WELCOME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type StrangerAddress =
  | { ok: true; digits: string; numbers: string[] }
  | { ok: false; why: "no-phone" | "not-a-person" | "own-number" | "unsure" };

/** Anything that is a WhatsApp address rather than a phone: a JID of any
 *  kind (group, broadcast, newsletter, lid, user), or an old-style group
 *  id ("<creator>-<timestamp>"). */
function looksLikeJid(raw: string): boolean {
  return /@|broadcast|newsletter|^\s*\d+-\d+\s*$/i.test(raw);
}

/**
 * The number a welcome may go to: `phone` (the chat id's, or the contact
 * record's), else the envelope's alternate phone. `numbers` is every
 * usable number the envelope carried (one, or it is refused as unsure),
 * for the stranger checks. `lid`: the envelope's LID, when it had one.
 */
export function strangerWelcomeAddress(p: {
  phone?: string | null;
  altPhone?: string | null;
  lid?: string | null;
  botNumbers: ReadonlyArray<string | null | undefined>;
}): StrangerAddress {
  const raws = [p.phone, p.altPhone].map((r) => (typeof r === "string" ? r.trim() : "")).filter(Boolean);
  if (raws.some(looksLikeJid)) return { ok: false, why: "not-a-person" };
  const lid = lidDigits(p.lid);
  if (lid && raws.some((r) => r.replace(/\D/g, "") === lid)) return { ok: false, why: "not-a-person" };
  const numbers = [...new Set(raws.map((r) => e164Digits(r)).filter((d): d is string => !!d))];
  if (numbers.length === 0) return { ok: false, why: "no-phone" };
  const own = new Set(p.botNumbers.map((n) => (n ? e164Digits(n) : null)).filter(Boolean));
  if (numbers.some((n) => own.has(n))) return { ok: false, why: "own-number" };
  if (numbers.length > 1) return { ok: false, why: "unsure" };
  return { ok: true, digits: numbers[0], numbers };
}

/** What is on record for the sender, counted across every number and the
 *  resolved user. */
export interface StrangerFacts {
  /** Memberships with no `leftAt`, ordinary or guest. */
  liveMemberships: number;
  /** Player list profiles in any status, and pending sign-ups for his number. */
  poolProfiles: number;
  /** Club connects and setup sessions he is the organiser of. */
  organiserRecords: number;
  /** Web sign-up codes ever asked for his number (`PhoneOtp`, used or not). */
  signUpCodes: number;
  /** Users found for him that were never in any club (no membership row at
   *  all): mid sign-up or club setup on the web. */
  usersNeverInAClub: number;
  /** Records that know his LID (a club connect DM, a group add). */
  aliasMatches: number;
}

export function isStranger(f: StrangerFacts): boolean {
  return (
    f.liveMemberships === 0 &&
    f.poolProfiles === 0 &&
    f.organiserRecords === 0 &&
    f.signUpCodes === 0 &&
    f.usersNeverInAClub === 0 &&
    f.aliasMatches === 0
  );
}

/** Turkish for a +90 number, else English. */
export function strangerWelcomeLang(digits: string): Lang {
  return digits.startsWith("90") ? "tr" : "en";
}

/** Every key for one number starts with this; the closing ":" keeps one
 *  number from being another's prefix. */
export function strangerWelcomeKeyPrefix(digits: string): string {
  return `${STRANGER_WELCOME_KIND}:${digits}:`;
}

export type StrangerWelcomeDecision = { send: true; key: string } | { send: false; why: "welcomed-recently" };

export function decideStrangerWelcome(p: {
  digits: string;
  /** The newest welcome key for this number and when it was written. */
  newest: { key: string; createdAt: Date } | null;
  now: Date;
}): StrangerWelcomeDecision {
  const prefix = strangerWelcomeKeyPrefix(p.digits);
  if (!p.newest) return { send: true, key: `${prefix}1` };
  if (p.now.getTime() - p.newest.createdAt.getTime() < STRANGER_WELCOME_WINDOW_MS) return { send: false, why: "welcomed-recently" };
  const n = Number(p.newest.key.slice(prefix.length));
  // A counter that cannot be read is never reused: the clock stands in.
  return { send: true, key: `${prefix}${Number.isSafeInteger(n) && n > 0 ? n + 1 : p.now.getTime()}` };
}

/** The welcome, in his language. */
export function strangerWelcomeText(lang: Lang | string | null | undefined, link: string): string {
  const c = poolStrangerCopy(normaliseLang(lang));
  return [c.hello, c.what, c.how, c.join({ link })].join("\n\n");
}
