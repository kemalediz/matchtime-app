/**
 * THE ONE-OFF DISTANCE QUESTION: WHO IS ASKED (Kemal, 8 Dec 2026 14:17;
 * review of 53d0be50). PURE. The I/O is `scripts/pool-distance-ask-once.ts`.
 *
 * Members who joined before the details question asked how far they will
 * travel sit on the default 3 miles. They are asked once, by hand, under
 * the later question's purpose with their own refId (`details-rules.ts`
 * `distanceAskRefId`), so the same reader reads the answer.
 *
 *   distanceAskDue           he is asked: an ACTIVE, consented member with a
 *                            number, not a staff test, still on the default
 *                            distance, whose club DM opt-out does not cover
 *                            him (`optedOutOfDms`, as pool offers at
 *                            dispatch), whom the daily later question will
 *                            not ask anyway, and who was never asked the
 *                            distance (no question since it carried the
 *                            distance, no answer since then, this one never
 *                            queued).
 *   laterQuestionStillComing the daily later question (`details.ts`
 *                            `sweepPoolDetailsAsks`) may still ask him: it
 *                            carries the distance, and a distance-only answer
 *                            to the one-off would mark the details answered
 *                            and take his times question away. So everyone
 *                            it may still ask is left to it.
 *   distanceAskRoomToday     how many more may be queued today: at most
 *                            POOL_DETAILS.perRun a London day, across runs.
 *   DISTANCE_ASK_CANDIDATES_SQL the script's coarse read. Every predicate in
 *                            it is one `distanceAskDue` enforces too (pinned
 *                            by the test), so the SQL never lets in more,
 *                            and never drops someone the rule would ask.
 *
 * No reliable signal says a member chose 3 miles on purpose: the full form
 * shows the travel choice with 3 already picked, and a manage-page save is
 * not recorded apart from any other profile write (`savePoolFields` is also
 * how a WhatsApp answer is saved). So a member on 3 is asked; the script
 * prints how many joined while the full form was the sign-up.
 */
import { POOL_DETAILS } from "./details-rules";
import { optedOutOfDms } from "./dispatch-rules";
import { DEFAULT_POOL_TRAVEL_MILES } from "./rules";
import type { DmSubField } from "../dm-subscriptions";

const DAY = 24 * 3600_000;

export const POOL_DISTANCE_ASK = Object.freeze({
  /** When the welcome's and the later question started asking the distance
   *  (commit 3b6aa7d0). A question sent, or an answer saved, since then
   *  means he was asked already. */
  askedSince: new Date("2026-12-08T12:19:16Z"),
  /** When the short /play form (no travel choice) replaced the full form
   *  (commit bf0a2f33). Reported only, never a filter. */
  shortFormSince: new Date("2026-11-04T16:40:40Z"),
});

export interface DistanceAskFacts {
  status: string;
  consentAt: Date | null;
  staffTest: boolean;
  hasPhone: boolean;
  maxMiles: number;
  /** His live memberships' DM preferences, as dispatch loads them. */
  memberships: ReadonlyArray<Record<DmSubField, boolean> & { subPrefsUpdatedAt: Date | null }>;
  /** Every day he has is still the short form's whole day. */
  hoursPending: boolean;
  /** He answered the details question, ever ("pool-details:<id>:answered"). */
  detailsAnswered: boolean;
  /** The daily later question was queued for him, ever. */
  laterQuestionQueued: boolean;
  answeredSinceDistanceAsked: boolean;
  askedSinceDistanceAsked: boolean;
  distanceAskQueued: boolean;
  now: Date;
}

export function laterQuestionStillComing(f: Pick<DistanceAskFacts, "status" | "consentAt" | "hoursPending" | "detailsAnswered" | "laterQuestionQueued" | "now">): boolean {
  if (f.status !== "active" || !f.consentAt || !f.hoursPending || f.detailsAnswered || f.laterQuestionQueued) return false;
  return f.now.getTime() - f.consentAt.getTime() <= POOL_DETAILS.secondAskWithinDays * DAY;
}

export function distanceAskDue(f: DistanceAskFacts): boolean {
  if (f.status !== "active" || !f.consentAt || f.staffTest || !f.hasPhone) return false;
  if (f.maxMiles !== DEFAULT_POOL_TRAVEL_MILES) return false;
  if (optedOutOfDms({ memberships: f.memberships, poolConsentAt: f.consentAt })) return false;
  if (laterQuestionStillComing(f)) return false;
  return !f.answeredSinceDistanceAsked && !f.askedSinceDistanceAsked && !f.distanceAskQueued;
}

export function distanceAskRoomToday(queuedToday: number): number {
  return Math.max(0, POOL_DETAILS.perRun - queuedToday);
}

/** The script's coarse read of candidates. $1: the default distance. */
export const DISTANCE_ASK_CANDIDATES_SQL = `SELECT p.id, p."userId", p.status, p."consentAt", p."staffTest", p."maxMiles", p.language, p."displayName", p."createdAt", u."phoneNumber" AS phone
  FROM "PoolProfile" p
  JOIN "User" u ON u.id = p."userId"
 WHERE p.status = 'active'
   AND p."consentAt" IS NOT NULL
   AND p."staffTest" = false
   AND p."maxMiles" = $1
   AND u."phoneNumber" IS NOT NULL
 ORDER BY p."consentAt" ASC
 LIMIT 2000`;
export const DISTANCE_ASK_CANDIDATES_PARAMS: readonly unknown[] = [DEFAULT_POOL_TRAVEL_MILES];
