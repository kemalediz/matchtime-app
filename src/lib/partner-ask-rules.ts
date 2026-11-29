/**
 * ASKING A PARTNER CLUB FOR A PLAYER, THE PURE RULES (slice S2, 2026-10-16).
 * Plan: MDs/cross-club-player-ask-plan-2026-10-16.md, sections 3.3 to 3.5
 * and 3.13; decisions D3, D4, D8 and D12 (section 0).
 *
 *   canAsk            may this club ask this partner now, for this match?
 *   partnerReachable  may MatchTime post in the partner's players' group?
 *   askWindows        the cut-off (`postBy`) and the close (`closesAt`)
 *   closeReason       should an open ask close now, and why?
 *
 * THE CUT-OFF (Kemal, 2026-10-16): the last partner ask goes out at least
 * `PARTNER_ASK_CUTOFF_DEFAULT_HOURS` (club-partnership-rules.ts, 2 since
 * 2026-10-29) before kickoff by default, the asking club's setting
 * (`partnerAskCutoffHours`, 1 to 24). Nothing is requested, approved or
 * posted after `postBy`; an ask still waiting for the partner's approval
 * expires there. A posted ask stays open for volunteers until kickoff
 * (`closesAt`) or until the place is filled.
 *
 * Pure: no database, no model. Code decides; nothing here reads words.
 */
import type { ClubRole } from "./club-partnership-rules";
import { t } from "./i18n/t";
import { dayLabel, weekdayLabel } from "./i18n/dates";
import { computeProximity, londonDateKey } from "./proximity";
import { formatLondon } from "./london-time";

/** D12: at most this many asks a London day into one partner group. */
export const PARTNER_ASKS_PER_DAY = 2;

/** The statuses of an ask that is still open. One per (match, partner):
 *  a partial unique index holds it (prisma/sql/partner-ask-check.sql). */
export const OPEN_ASK_STATUSES = ["awaiting-approval", "posted"] as const;
export type PartnerAskStatus = "awaiting-approval" | "posted" | "filled" | "declined" | "expired" | "cancelled" | "refused";
/** How an organiser asked. Nothing asks by itself (Kemal, 2026-11-08): the
 *  automatic match-day ask is gone; "auto" survives only on old rows and in
 *  the database CHECK (prisma/sql/partner-ask-check.sql). */
export type PartnerAskVia = "button" | "hq" | "dm" | "group" | "link";

/** Plan 3.13: a post whose WhatsApp id never came back is reported to the
 *  asking club's organisers after this long, never silently. */
export const MISSING_POST_ID_AFTER_MS = 10 * 60 * 1000;

const HOUR = 60 * 60 * 1000;
const LIVE_MATCH = new Set(["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"]);

export function isOpenAskStatus(status: string): boolean {
  return (OPEN_ASK_STATUSES as readonly string[]).includes(status);
}

/** The cut-off and the close for a match at `kickoff`. */
export function askWindows(kickoff: Date, cutoffHours: number): { postBy: Date; closesAt: Date } {
  return { postBy: new Date(kickoff.getTime() - cutoffHours * HOUR), closesAt: new Date(kickoff.getTime()) };
}

export type AskRefusal =
  | "partnership-inactive"
  | "not-admin"
  | "not-next-match"
  | "match-not-open"
  | "no-places"
  | "too-late"
  | "already-open"
  | "daily-cap"
  | "bad-number"
  | PartnerGateRefusal;

export interface CanAskInput {
  partnershipStatus: string;
  via: PartnerAskVia;
  /** The requester's role in the asking club; null when unknown. */
  requesterRole: ClubRole | null;
  /** `isNextUpcomingForPosting` for this match in the asking club. */
  isNextMatch: boolean;
  matchStatus: string;
  matchHistorical: boolean;
  placesOpen: number;
  /** The number asked for (P4, D-5): the organiser's choice, 1 up to the
   *  open places, for the whole round. Asking in words passes `placesOpen`. */
  places: number;
  now: Date;
  postBy: Date;
  /** An ask to this partner for this match is already open. */
  openAskForPair: boolean;
  /** Asks already counted against the partner group today (D12). */
  partnerAsksToday: number;
}

export type CanAskResult = { ok: true } | { ok: false; refusal: AskRefusal };

/** May the asking club ask now? The order is the order an organiser can
 *  act on: the pairing first, then the game, then the limits.
 *
 *  THE ONE SWITCH (Kemal, 2026-11-08: "It is either on or off"): an ACTIVE
 *  pairing. There is no club setting for when to ask, and nothing asks by
 *  itself: an owner or admin of the asking club asks, every time. */
export function canAsk(i: CanAskInput): CanAskResult {
  const no = (refusal: AskRefusal): CanAskResult => ({ ok: false, refusal });
  if (i.partnershipStatus !== "active") return no("partnership-inactive");
  if (i.requesterRole !== "OWNER" && i.requesterRole !== "ADMIN") return no("not-admin");
  if (i.matchHistorical || !LIVE_MATCH.has(i.matchStatus)) return no("match-not-open");
  if (!i.isNextMatch) return no("not-next-match");
  if (i.placesOpen <= 0) return no("no-places");
  if (!Number.isInteger(i.places) || i.places < 1 || i.places > i.placesOpen) return no("bad-number");
  if (i.now.getTime() >= i.postBy.getTime()) return no("too-late");
  if (i.openAskForPair) return no("already-open");
  if (i.partnerAsksToday >= PARTNER_ASKS_PER_DAY) return no("daily-cap");
  return { ok: true };
}

export type PartnerGateRefusal =
  | "partner-muted"
  | "partner-dormant"
  | "partner-not-approved"
  | "partner-paused"
  | "partner-setting-up"
  | "partner-no-group"
  | "partner-not-postable";

export interface PartnerGateInput {
  whatsappGroupId: string | null;
  whatsappBotEnabled: boolean;
  dormantAt: Date | null;
  /** `isClubApproved`. */
  approved: boolean;
  /** Billing pause, already read through `isBillingPaused`. */
  billingPaused: boolean;
  settingUp: boolean;
  /** `isGroupPostable` for the partner's players' group. */
  groupPostable: boolean;
}

/** May MatchTime post in the partner's players' group at all? Null: yes. */
export function partnerReachable(p: PartnerGateInput): PartnerGateRefusal | null {
  if (!p.approved) return "partner-not-approved";
  if (p.dormantAt) return "partner-dormant";
  if (p.billingPaused) return "partner-paused";
  if (p.settingUp) return "partner-setting-up";
  if (!p.whatsappGroupId) return "partner-no-group";
  if (!p.whatsappBotEnabled) return "partner-muted";
  if (!p.groupPostable) return "partner-not-postable";
  return null;
}

/**
 * A PAUSED partner (plan 2.1, P4): dormant, or billing-paused (already
 * read through `isBillingPaused`). It stays a partner, but MatchTime is
 * switched off in its groups, so an ask is HELD for it: the panel shows it
 * as paused and does not offer it, and "all partners" skips it.
 */
export function isPartnerPaused(p: { dormantAt: Date | null | undefined; billingPaused: boolean }): boolean {
  return (p.dormantAt !== null && p.dormantAt !== undefined) || p.billingPaused;
}

/** The refusals that mean the partner is paused (`isPartnerPaused`). */
export const PAUSED_REFUSALS: ReadonlySet<string> = new Set(["partner-dormant", "partner-paused"]);

/** A round's key (P4): asks sent together share `roundId`; an ask with
 *  none (an older row) is a round of its own. */
export function roundKey(ask: { id: string; roundId: string | null }): string {
  return ask.roundId ?? ask.id;
}

/** Which partners a round asks (P4): the ticked ones, or every active one
 *  for "all"; a paused partner is never asked, and is named. */
export function roundPartners<P extends { partnershipId: string; paused: boolean }>(
  partners: P[],
  ticked: string[] | "all",
): { ask: P[]; skippedPaused: P[] } {
  const chosen = ticked === "all" ? partners : partners.filter((p) => ticked.includes(p.partnershipId));
  return { ask: chosen.filter((p) => !p.paused), skippedPaused: chosen.filter((p) => p.paused) };
}

export type CloseReason =
  | "match-cancelled"
  | "partnership-inactive"
  | "approval-expired"
  | "filled"
  | "kickoff"
  /** An owner or admin of the asking club cancelled the round (P4). */
  | "organiser-cancelled";

export interface CloseInput {
  status: string;
  now: Date;
  postBy: Date;
  closesAt: Date;
  /** The match's kickoff now. A different time from `closesAt` means it moved. */
  matchDate: Date;
  matchStatus: string;
  partnershipStatus: string;
  placesOpen: number;
  /** P4: the guests of this ask's ROUND who have a place (CONFIRMED), from
   *  any of its asks, and the number the round asked for. */
  roundPlaced: number;
  roundWanted: number;
  /** The asking club has no squad limit (open-squad.ts). Its `placesOpen`
   *  is only the automatic count (the shortfall below the minimum), so it
   *  never closes the ask; the round's own number does (review of #639).
   *  Absent: off. */
  openSquad?: boolean;
}

/** Should this open ask close now, and why? Null: it stays open. Filled:
 *  the round has its number, or (a fixed squad) the match has no open
 *  place left however it went (a guest, a home IN, an organiser's add). */
export function closeReason(i: CloseInput): CloseReason | null {
  if (!isOpenAskStatus(i.status)) return null;
  if (i.matchStatus === "CANCELLED") return "match-cancelled";
  if (i.partnershipStatus !== "active") return "partnership-inactive";
  if (i.roundPlaced >= i.roundWanted || (i.openSquad !== true && i.placesOpen <= 0)) return "filled";
  if (i.status === "awaiting-approval" && i.now.getTime() >= i.postBy.getTime()) return "approval-expired";
  if (i.now.getTime() >= i.closesAt.getTime()) return "kickoff";
  return null;
}

/**
 * A MOVED game (review H3): the ask is not closed. Its cut-off and close
 * follow the new kickoff, with the club's same hours, so a picked guest
 * keeps his place and nobody is told the game is off. Null: not moved.
 */
export function movedWindows(p: { closesAt: Date; matchDate: Date; cutoffHours: number }): { postBy: Date; closesAt: Date } | null {
  if (p.matchDate.getTime() === p.closesAt.getTime()) return null;
  return askWindows(p.matchDate, p.cutoffHours);
}

/** The status an ask closes into. Only a POSTED ask can be filled through
 *  its post; one still waiting for approval is cancelled when the place
 *  fills by another route. */
export function closedStatus(reason: CloseReason, status: string): PartnerAskStatus {
  if (reason === "filled") return status === "posted" ? "filled" : "cancelled";
  if (reason === "approval-expired" || reason === "kickoff") return "expired";
  return "cancelled";
}

/** Why an ask its admins were asked to approve closed, as they are told. */
export type PartnerAdminsCloseLine = "filled" | "cancelled" | "off" | "expired" | "closed";

/** Who hears about a close (D8): the partner group only about an ask it
 *  saw; the asking organisers when nobody came or it never got posted.
 *
 *  THE PARTNER'S ADMINS (Monday night vets and FNF HQ, 2026-11-09): an ask
 *  still waiting for their approval was put to them as a question, so when
 *  it closes they hear one line saying it is no longer needed, and why.
 *  Never its players' group, which never saw it. A waiting ask always
 *  expires at its cut-off, before kickoff, so "kickoff" never closes one;
 *  and a POSTED ask's close is the players' group's line, as before. */
export function closeTells(
  reason: CloseReason,
  status: string,
  volunteers: number,
): {
  partnerGroup: "filled" | "off" | "not-needed" | null;
  partnerAdmins: PartnerAdminsCloseLine | null;
  asker: "expired-approval" | "nobody" | null;
} {
  const posted = status === "posted";
  const waiting = status === "awaiting-approval";
  const adminLine: Record<CloseReason, PartnerAdminsCloseLine | null> = {
    filled: "filled",
    "organiser-cancelled": "cancelled",
    "match-cancelled": "off",
    "approval-expired": "expired",
    "partnership-inactive": "closed",
    kickoff: null,
  };
  return {
    partnerAdmins: waiting ? adminLine[reason] : null,
    partnerGroup: !posted
      ? null
      : reason === "filled"
        ? "filled"
        : reason === "organiser-cancelled"
          ? "not-needed"
          : reason === "kickoff"
            ? null
            : "off",
    asker: reason === "approval-expired" ? "expired-approval" : reason === "kickoff" && posted && volunteers === 0 ? "nobody" : null,
  };
}

/** Do two games' windows overlap? Each is kickoff minus an hour to kickoff
 *  plus its length plus an hour (plan 3.6: travel either side). */
export function gamesOverlap(a: { kickoff: Date; durationMins: number }, b: { kickoff: Date; durationMins: number }): boolean {
  const HOUR_MS = 3600_000;
  const start = (g: { kickoff: Date }) => g.kickoff.getTime() - HOUR_MS;
  const end = (g: { kickoff: Date; durationMins: number }) => g.kickoff.getTime() + g.durationMins * 60_000 + HOUR_MS;
  return start(a) < end(b) && start(b) < end(a);
}

/**
 * The organisers' short-squad notice, with the line offering to ask the
 * partner clubs (slice S5) when there are any to ask. With none (every
 * club without a partner) the notice is returned EXACTLY as it was.
 */
export function withPartnerOffer(text: string, partners: string[] | null, link: string, lang: string | null): string {
  if (!partners || partners.length === 0) return text;
  return `${text}\n\n${t(lang).xask_offer_line({ partners: partners.join(", "), link })}`;
}

/**
 * WHEN THE GAME IS, AS THE POST'S HEADLINE SAYS IT (Kemal, 2026-11-16):
 * "need *6 players* for tomorrow!". The calendar-day distance is the shared
 * proximity helper's (`computeProximity`, London days), never worked out
 * here: the same London day is tonight, or today for a kickoff before
 * 17:00 London (a morning or daytime game, review of #612); the next day is
 * tomorrow, a day later in the week is its weekday ("Tuesday" / "Salı"),
 * and a week or more away the date ("Tue 24 Nov"), so a bare weekday can
 * never mean this week's. The full date and time are on the post's own
 * line below it.
 */
export type AskPostDay = { kind: "tonight" } | { kind: "today" } | { kind: "tomorrow" } | { kind: "day"; label: string };

/** A kickoff from this London hour on is "tonight"; before it, "today". */
export const ASK_POST_EVENING_HOUR = 17;

export function askPostDay(lang: string | null | undefined, kickoff: Date, now: Date): AskPostDay {
  const { daysOut } = computeProximity(kickoff, "en", now);
  if (daysOut <= 0) return Number(formatLondon(kickoff, "H")) >= ASK_POST_EVENING_HOUR ? { kind: "tonight" } : { kind: "today" };
  if (daysOut === 1) return { kind: "tomorrow" };
  return { kind: "day", label: daysOut < 7 ? weekdayLabel(lang, kickoff) : dayLabel(lang, kickoff) };
}

/** A post built this long before it goes out is rendered again. */
export const ASK_POST_STALE_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * IS THE POST'S DAY WORD STALE BY THE TIME IT GOES OUT? (review of #612)
 * The post is queued with "tonight" / "tomorrow" fixed in its text, and a
 * held post (a Pi without quoted ids, a midnight in between) can go out
 * later. Going out on another London day, or more than 6 hours after it
 * was built: true, and the dispatcher renders it again (`freshAskPostText`).
 */
export function askPostStale(builtAt: Date, sendAt: Date): boolean {
  if (londonDateKey(builtAt) !== londonDateKey(sendAt)) return true;
  return sendAt.getTime() - builtAt.getTime() > ASK_POST_STALE_AFTER_MS;
}
