/**
 * THE POOL'S DM TEXT (slice L2). PURE. The words are in the string tables
 * (`pool_dm_*` in src/lib/i18n/strings.*.ts); the numbers in them come from
 * `rules.ts` and the links from the paths, so nothing is typed twice.
 */
import { appUrl } from "../app-url";
import { PRIVACY_PATH } from "../privacy-policy";
import { t } from "../i18n/t";
import type { Lang } from "../i18n/lang";
import { poolDetailsCopy } from "../i18n/pool-details";
import { joinChoice, joinList } from "../i18n/text";
import type { DetailsSummary } from "./details-rules";
import { WEEK_ORDER } from "./form-state";
import { poolPageCopy } from "./page-copy";
import { POOL_PLAY_PATH } from "./paths";
import { POOL_CAPS } from "./rules";
import { DEFAULT_POOL_SPORT, formatsOf } from "./sports";

export function poolFirstName(displayName: string | null | undefined): string | null {
  const first = (displayName ?? "").trim().split(/\s+/)[0];
  return first ? first : null;
}

/** The ONE reply to the message that confirmed his sign-up: three short
 *  lines (Kemal, 18 Dec 2026). `askDays`: his days, when his profile still
 *  holds only the short form's days (2026-11-04); then the first line names
 *  them and the second asks his times, formats and travel
 *  (`poolDetailsQuestion`). Without them: two lines. */
export function poolWelcomeText(lang: Lang, p: { displayName: string; earlyList: boolean; manageLink: string; askDays?: readonly number[] | null }): string {
  const s = t(lang);
  const ask = p.askDays && p.askDays.length ? p.askDays : null;
  const base = {
    name: poolFirstName(p.displayName),
    perWeek: POOL_CAPS.perPlayerPerWeek,
    manageLink: p.manageLink,
    privacyLink: appUrl(PRIVACY_PATH),
    details: ask ? poolDetailsQuestion(lang) : null,
  };
  return p.earlyList ? s.pool_dm_welcome_early(base) : s.pool_dm_welcome({ ...base, days: ask ? daysChoiceInWords(lang, ask) : null });
}

// ── His times and formats, asked on WhatsApp (2026-11-04) ─────────────

/** His days in words, Monday first: "Tuesday and Saturday". */
export function daysInWords(lang: Lang, days: readonly number[]): string {
  const names = poolPageCopy(lang).fields.dayNames;
  return joinList(lang, WEEK_ORDER.filter((d) => days.includes(d)).map((d) => names[d]));
}

/** His days as a choice, Monday first: "Tuesday or Saturday". */
export function daysChoiceInWords(lang: Lang, days: readonly number[]): string {
  const names = poolPageCopy(lang).fields.dayNames;
  return joinChoice(lang, WEEK_ORDER.filter((d) => days.includes(d)).map((d) => names[d]));
}

/** Football's formats as the question offers them: "5, 7, 8, 9 or 11-a-side". */
export function formatsChoice(lang: Lang): string {
  return poolDetailsCopy(lang).formatsChoice(joinChoice(lang, formatsOf(DEFAULT_POOL_SPORT).map(String)));
}

/** The welcome's one-line question about his times, formats and travel. */
export function poolDetailsQuestion(lang: Lang): string {
  return poolDetailsCopy(lang).question({ formats: formatsChoice(lang) });
}

/** The ONE later question, if he never answered the welcome's. */
export function poolDetailsAskText(lang: Lang, p: { displayName: string | null; days: readonly number[]; manageLink: string }): string {
  return poolDetailsCopy(lang).ask({ name: poolFirstName(p.displayName), days: daysInWords(lang, p.days), formats: formatsChoice(lang), manageLink: p.manageLink });
}

/** The one-off distance question (8 Dec 2026, scripts/pool-distance-ask-once.ts). */
export function poolDistanceAskText(lang: Lang, p: { displayName: string | null }): string {
  return poolDetailsCopy(lang).distanceAsk({ name: poolFirstName(p.displayName) });
}

/** His saved days, formats and travel in words: the saved-details line's
 *  pieces, also the "nothing near you" reply's settings line
 *  (`dm-games-copy.ts`), so both say his settings the same way. */
export function detailsSummaryWords(lang: Lang, summary: DetailsSummary): { days: string; formats: string; travel: string } {
  const c = poolDetailsCopy(lang);
  const names = poolPageCopy(lang).fields.dayNames;
  const days = joinList(
    lang,
    summary.days.map((d) =>
      d.any ? c.dayAnyTime(names[d.day]) : c.dayRanges(names[d.day], joinList(lang, d.ranges.map((r) => c.range(r.from, r.to, r.to === "24:00")))),
    ),
  );
  const formats = summary.formats && summary.formats.length ? c.formatsSaved(joinList(lang, summary.formats.map(String))) : c.anyFormat;
  return { days, formats, travel: c.travelSaved(summary.maxMiles) };
}

/** After his answer was saved: what his profile says now. */
export function poolDetailsSavedText(lang: Lang, summary: DetailsSummary, manageLink: string): string {
  return poolDetailsCopy(lang).saved({ ...detailsSummaryWords(lang, summary), manageLink });
}

/** His answer could not be read for sure: once, what he meant. */
export function poolDetailsReaskText(lang: Lang, manageLink: string): string {
  return poolDetailsCopy(lang).reask({ manageLink });
}

/** He has a profile already and sent a waiting sign-up's code: his own
 *  profile stays his (a stopped one is started again from his link). */
export function poolAlreadyText(lang: Lang, status: "active" | "paused" | "stopped", manageLink: string): string {
  return status === "stopped" ? t(lang).pool_dm_already_stopped({ manageLink }) : t(lang).pool_dm_already({ manageLink });
}

/** A code that did not work. Never carries a code: nobody learns one. */
export function poolCodeReplyText(kind: "expired" | "wrong-code" | "not-yours", lang: Lang): string {
  if (kind === "not-yours") return t(lang).pool_dm_code_not_yours;
  const playLink = appUrl(POOL_PLAY_PATH);
  return kind === "expired" ? t(lang).pool_dm_code_expired({ playLink }) : t(lang).pool_dm_code_wrong({ playLink });
}

/** Slice L3: the one line to a number that sent a member's code. Names no
 *  account and no person; the member finishes on his own page. */
export function poolClaimWaitText(lang: Lang): string {
  return t(lang).pool_dm_claim_wait;
}
