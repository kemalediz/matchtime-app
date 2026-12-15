/**
 * THE CLEAR BOOKING CONFIRMATION (Kemal, 14 Dec 2026, T613). PURE: facts
 * in, lines out. One structure for every DM that tells a player outside
 * the club's group his place is confirmed:
 *
 *   ✅ Your place is confirmed!
 *   You're playing with <Club> on <Tue 15 Dec, 21:30>, at <Venue> (<address>). Map: <link>
 *   The team is expecting you, so please arrive 10 minutes early.
 *   [the caller's fee or first-game-free line, its words unchanged]
 *   Can't make it? You can give your place back here: <link>
 *
 * The caller adds its own footer (the manage link). A missing fact drops
 * only its own part: never "undefined" or empty brackets. Words:
 * `src/lib/i18n/booking-confirm.{en,tr}.ts`.
 */
import { bookingConfirmCopy } from "./i18n/booking-confirm";
import { dayCommaTimeLabel } from "./i18n/dates";
import type { Lang } from "./i18n/lang";

export type BookingGiveBack = { kind: "link"; link: string } | { kind: "reply-out" } | null;

export interface BookingConfirmFacts {
  club: string;
  kickoff: Date;
  venue: string | null;
  address: string | null;
  mapUrl: string | null;
  /** The caller's own lines (who brought him, the fee or first-game-free),
   *  as it words them, in order; null or blank for none. */
  extra?: string | null | ReadonlyArray<string | null>;
  giveBack: BookingGiveBack;
}

const filled = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim() : null);

/** "Goals North Cheam (Cheam Common Rd, ...)", or whichever is known. An
 *  address that already starts with the venue's name stands alone. */
function whereOf(venue: string | null, address: string | null): string | null {
  const v = filled(venue);
  const a = filled(address);
  if (v && a) return a.toLocaleLowerCase().startsWith(v.toLocaleLowerCase()) ? a : `${v} (${a})`;
  return v ?? a;
}

export function bookingConfirmLines(lang: Lang, f: BookingConfirmFacts): string[] {
  const c = bookingConfirmCopy(lang);
  const giveBack = !f.giveBack ? null : f.giveBack.kind === "link" ? c.give_back_link({ link: f.giveBack.link }) : c.give_back_out;
  return [
    c.head,
    c.playing({ club: f.club, day: dayCommaTimeLabel(lang, f.kickoff), where: whereOf(f.venue, f.address), map: filled(f.mapUrl) }),
    c.arrive,
    ...(Array.isArray(f.extra) ? f.extra : [f.extra as string | null | undefined]).map(filled),
    giveBack,
  ].filter((x): x is string => !!x);
}

export function bookingConfirmText(lang: Lang, f: BookingConfirmFacts): string {
  return bookingConfirmLines(lang, f).join("\n");
}

/**
 * HE IS BOOKED, AND HIS DM WAS NEITHER YES NOR NO (Kemal, 15 Dec 2026,
 * T624): one reassuring line with the confirmation's own day and time
 * label, and no give-back or settings link (Erhan pasted his confirmation
 * back and got a second give-back message).
 */
export function bookedStillText(lang: Lang, p: { club: string; kickoff: Date; bench: boolean }): string {
  const c = bookingConfirmCopy(lang);
  const words = { club: p.club, day: dayCommaTimeLabel(lang, p.kickoff) };
  return p.bench ? c.still_bench(words) : c.still_in(words);
}

/** A Maps search for a place the club has not linked: its address, else its name. */
export function mapSearchUrl(text: string | null | undefined): string | null {
  const q = filled(text);
  if (!q) return null;
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: q }).toString()}`;
}

/** The map link the confirmation shows: the club's linked place, else a
 *  Maps search of the address, else of the venue's name, else none. */
export function bookingMapUrl(p: { mapUrl: string | null | undefined; address: string | null | undefined; venue: string | null | undefined }): string | null {
  return filled(p.mapUrl) ?? mapSearchUrl(filled(p.address) ?? p.venue);
}

/** A partner club's guest (first come, or picked from the bench): the
 *  fee a game as the ask post told it (no price when unknown), "pay link
 *  after the game" only when the club collects through MatchTime, and the
 *  give-back by OUT only when his DM OUT reaches this match (plan 3.7,
 *  review of af4b312f). */
export function guestBookingConfirmText(
  lang: Lang,
  p: {
    club: string;
    kickoff: Date;
    venue: string | null;
    address: string | null;
    mapUrl: string | null;
    fee: string | null;
    payLink: boolean;
    out: boolean;
  },
): string {
  const fee = filled(p.fee);
  return bookingConfirmText(lang, {
    club: p.club,
    kickoff: p.kickoff,
    venue: p.venue,
    address: p.address,
    mapUrl: bookingMapUrl(p),
    extra: fee ? bookingConfirmCopy(lang).guest_fee({ fee, payLink: p.payLink }) : null,
    giveBack: p.out ? { kind: "reply-out" } : null,
  });
}
