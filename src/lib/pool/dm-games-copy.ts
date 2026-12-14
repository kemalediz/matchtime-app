/**
 * A PLAYER-LIST MEMBER'S OWN DM, ANSWERED: THE WORDS (Kemal, 14 Dec 2026,
 * T606). PURE: facts in, text out. The four screens of the approved
 * mock-ups; the rules are `dm-games-rules.ts`, the I/O `dm-games.ts`.
 *
 * Facts only, from the game's record and his own profile: club, format,
 * day and time, venue and postcode, distance, places open, and "first game
 * free" for a club that gives it (`first-game-free-rules.ts`, Sutton FC).
 * Never a price, an organiser's or member's name, or a phone number:
 * `DmGameFacts` has no field that could carry one. The further line, the
 * footer and "first game free" are the existing lines (`pool-near-miss`,
 * `pool-offer`, `pool-play`); the rest is `i18n/pool-dm-reply.*`.
 */
import { dayCommaTimeLabel } from "../i18n/dates";
import type { Lang } from "../i18n/lang";
import { poolDmReplyCopy } from "../i18n/pool-dm-reply";
import { poolCopy } from "../i18n/pool-offer";
import { t } from "../i18n/t";
import { detailsSummaryWords } from "./copy";
import type { DetailsSummary } from "./details-rules";
import { furtherLineOf, milesLabel } from "./offer-copy";
import { poolPageCopy } from "./page-copy";
import { sportLabel, type PoolSportKey } from "./sports";

export interface DmGameFacts {
  club: string;
  sport: PoolSportKey;
  /** Players a side, where the sport has formats; null otherwise. */
  format: number | null;
  /** No squad limit (open-squad.ts): no number a side is said. */
  noFormat?: boolean;
  kickoff: Date;
  venueName: string;
  /** The venue's address, read only for its postcode. */
  address: string | null;
  distanceMiles: number;
  places: number;
  /** The club gives a newcomer's first game free (Sutton FC). */
  firstGameFree: boolean;
  /** The real offer's tap link. */
  tapLink: string;
}

/** A full UK postcode in an address ("SM3 9BY"), or null. Data, not words. */
export function postcodeOf(address: string | null | undefined): string | null {
  const m = (address ?? "").toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/);
  return m ? `${m[1]} ${m[2]}` : null;
}

/** "7-a-side", or the sport's name when it has no format. */
function shortGame(lang: Lang, g: Pick<DmGameFacts, "sport" | "format" | "noFormat">): string {
  return g.format && !g.noFormat ? t(lang).sj_per_side_option({ perSide: g.format }) : sportLabel(g.sport, lang).toLocaleLowerCase(lang === "tr" ? "tr-TR" : "en-GB");
}

const venueOf = (g: Pick<DmGameFacts, "venueName" | "address">) => {
  const pc = postcodeOf(g.address);
  return `*${g.venueName}*${pc ? `, ${pc}` : ""}`;
};

const firstFree = (lang: Lang) => poolPageCopy(lang).signup.firstGameFree;

/** Screen 1: the nearest open game, a little beyond his own limit. */
export function poolDmFurtherText(lang: Lang, g: DmGameFacts & { limitMiles: number }, manageLink: string): string {
  const c = poolDmReplyCopy(lang);
  const lines = [
    c.further_game({ club: g.club, game: shortGame(lang, g), day: dayCommaTimeLabel(lang, g.kickoff), venue: venueOf(g), places: g.places }),
    furtherLineOf(lang, { distanceMiles: g.distanceMiles, limitMiles: g.limitMiles }),
    g.firstGameFree ? `🎁 ${firstFree(lang)}.` : null,
    c.book_cta({ link: g.tapLink }),
  ].filter((x): x is string => !!x);
  return [lines.join("\n"), poolCopy(lang).footer({ link: manageLink })].join("\n\n");
}

/** One game's card lines (screen 2). */
function gameCard(lang: Lang, g: DmGameFacts): string[] {
  const c = poolDmReplyCopy(lang);
  return [
    c.game_line({ club: g.club, game: shortGame(lang, g), day: dayCommaTimeLabel(lang, g.kickoff) }),
    `📍 ${venueOf(g)}. ${poolCopy(lang).distance(milesLabel(lang, g.distanceMiles))}`,
    `${c.places_open({ places: g.places })}${g.firstGameFree ? `. ${firstFree(lang)}` : ""}`,
  ];
}

/** Screen 2: open games within his own distance, the soonest first. One:
 *  the card and "reply YES"; two or three: numbered, "reply with the number". */
export function poolDmGamesText(lang: Lang, games: readonly DmGameFacts[], manageLink: string): string {
  const c = poolDmReplyCopy(lang);
  const footer = poolCopy(lang).footer({ link: manageLink });
  if (games.length === 1) {
    const g = games[0];
    return [[c.games_head({ n: 1 }), ...gameCard(lang, g), c.take_one({ link: g.tapLink })].join("\n"), footer].join("\n\n");
  }
  const items = games.map((g, i) => {
    const [first, ...rest] = gameCard(lang, g);
    return [`${i + 1}. ${first}`, ...rest, c.tap({ link: g.tapLink })].join("\n");
  });
  return [c.games_head({ n: games.length }), ...items, c.take_many, footer].join("\n\n");
}

/** Screen 3: nothing open near him; his saved settings and his link. */
export function poolDmNothingText(lang: Lang, p: { area: string | null; summary: DetailsSummary; manageLink: string }): string {
  const c = poolDmReplyCopy(lang);
  const words = detailsSummaryWords(lang, p.summary);
  return [c.nothing, c.settings({ area: p.area, ...words }), c.will_message, c.travel_further({ link: p.manageLink })].join("\n");
}

/** Screen 4: a question his profile and the open games don't answer. */
export function poolDmCantHelpText(lang: Lang, manageLink: string): string {
  return poolDmReplyCopy(lang).cant_help({ link: manageLink });
}

// ── A game whose club has not asked the player list (Kemal, 14 Dec 2026, 10:58) ──

/** The game's lines without the way to take it: a further game's line and
 *  how far, or the in-range card. */
function gameLines(lang: Lang, g: DmGameFacts & { limitMiles?: number | null }): string[] {
  const c = poolDmReplyCopy(lang);
  if (g.limitMiles != null) {
    return [
      c.further_game({ club: g.club, game: shortGame(lang, g), day: dayCommaTimeLabel(lang, g.kickoff), venue: venueOf(g), places: g.places }),
      furtherLineOf(lang, { distanceMiles: g.distanceMiles, limitMiles: g.limitMiles }),
      g.firstGameFree ? `🎁 ${firstFree(lang)}.` : null,
    ].filter((x): x is string => !!x);
  }
  return [c.games_head({ n: 1 }), ...gameCard(lang, g)];
}

/** To him: the game, and that its organiser is asked first. No link to
 *  take it yet: there is no offer until the organiser says yes. */
export function poolDmAskedClubText(lang: Lang, g: DmGameFacts & { limitMiles?: number | null }, manageLink: string): string {
  return [[...gameLines(lang, g), poolDmReplyCopy(lang).asked_club].join("\n"), poolCopy(lang).footer({ link: manageLink })].join("\n\n");
}

/** To him, the organiser said yes: the game's real offer, as screens 1 and 2. */
export function poolDmClubYesText(lang: Lang, g: DmGameFacts & { limitMiles?: number | null }, manageLink: string): string {
  const offer = g.limitMiles != null ? poolDmFurtherText(lang, { ...g, limitMiles: g.limitMiles }, manageLink) : poolDmGamesText(lang, [g], manageLink);
  return [poolDmReplyCopy(lang).club_yes, offer].join("\n");
}

/** To him, the organiser said no or did not answer by the cut-off. No names. */
export function poolDmClubNoText(lang: Lang, p: { club: string; kickoff: Date; manageLink: string }): string {
  return [poolDmReplyCopy(lang).club_no({ club: p.club, day: dayCommaTimeLabel(lang, p.kickoff) }), poolCopy(lang).footer({ link: p.manageLink })].join("\n\n");
}

/** His formats as an organiser reads them: "5 and 7-a-side", or "any format". */
export function formatsWords(lang: Lang, formats: readonly number[] | null): string {
  return detailsSummaryWords(lang, { days: [], formats: formats ? [...formats] : [], maxMiles: 0 }).formats;
}

/** To the club's organisers, in the club's language: first name, how far,
 *  his formats, and the link to answer. Never a number or a surname. */
export function poolOrganiserAskText(lang: Lang, p: { name: string; kickoff: Date; distanceMiles: number; formats: readonly number[] | null; link: string }): string {
  return poolDmReplyCopy(lang).organiser_ask({ name: p.name, day: dayCommaTimeLabel(lang, p.kickoff), miles: milesWords(lang, p.distanceMiles), formats: formatsWords(lang, p.formats), link: p.link });
}

/** "1.3 miles" / "1,3 mil". */
export function milesWords(lang: Lang, distanceMiles: number): string {
  const m = milesLabel(lang, distanceMiles);
  return lang === "tr" ? `${m.miles} mil` : `${m.miles} ${m.one ? "mile" : "miles"}`;
}
