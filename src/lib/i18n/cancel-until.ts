/**
 * What MatchTime says when an organiser calls off every game up to a
 * declared date, or lifts that break early (2026-12-05, `cancel-until.ts`):
 * "@Match Time cancel all games until 11 January", "@Match Time we're back
 * from 4 January", and the activities page's "No games until" box.
 *
 * Every date arrives already written in the club's language
 * (`i18n/dates.ts`). One object per language, typed by `CancelUntilCopy`,
 * so a line missing in either language is a `tsc` error. House rules (unit
 * tested in `__tests__/cancel-until-copy.test.ts`): no em or en dashes, no
 * slash as a separator, never "waiting list", Turkish never equal to
 * English.
 */
import { normaliseLang, type Lang } from "./lang";
import { CANCEL_UNTIL_EN } from "./cancel-until.en";
import { CANCEL_UNTIL_TR } from "./cancel-until.tr";

export interface CancelUntilCopy {
  /** The words want every game off but name no one day ("January or February"). */
  askDate: string;
  /** The date read is not a real day, is already gone, or is over a year away. */
  badDate: (error: "bad" | "past" | "too-far") => string;
  /** Several weekly games and the words name none. `options`: their names. */
  which: (p: { options: string[] }) => string;
  /** The club has no weekly game to pause. */
  noGames: string;
  /** The organiser's reply. `until`: the last day off; `dates`: the games
   *  off up to it; `restored`: games back on after a shortened break;
   *  `resume`: the first kickoff after, or null. */
  done: (p: { activityName: string; until: string; dates: string[]; restored: string[]; resume: string | null }) => string;
  /** The players' group post, one for the whole range. */
  groupPost: (p: { activityName: string; until: string; dates: string[]; restored: string[]; resume: string | null }) => string;
  /** By DM, from an organiser of several clubs: which club is unclear. */
  whichClub: (p: { clubs: string[] }) => string;
  /** The same break already set, and nothing left to cancel. */
  unchanged: (p: { activityName: string; until: string; resume: string | null }) => string;
  /** The organiser's reply to a break lifted. `restored`: games back on. */
  lifted: (p: { activityName: string; resume: string | null; restored: string[] }) => string;
  /** The players' group post for a break lifted. */
  liftGroupPost: (p: { activityName: string; resume: string | null; restored: string[] }) => string;
  /** "Back from" a day after the break already ends. */
  liftUnchanged: (p: { activityName: string; resume: string | null }) => string;
  /** No break is set. */
  noPause: string;
  /** The activities page's box. */
  web: {
    title: string;
    hint: string;
    save: string;
    clear: string;
    pausedUntil: (p: { until: string }) => string;
  };
}

const BY_LANG: Record<Lang, CancelUntilCopy> = { en: CANCEL_UNTIL_EN, tr: CANCEL_UNTIL_TR };

export function cancelUntilCopy(lang: Lang | string | null | undefined): CancelUntilCopy {
  return BY_LANG[normaliseLang(lang)];
}
