/**
 * THE ONLY I/O IN THIS DIRECTORY.
 *
 * Loads a `SquadState` once per batch. After this returns, the engine is
 * a pure function of that value: no lazy re-reads, no clock, no second
 * query hiding inside a decision. That is what makes the whole engine
 * unit-testable from a plain object (§12.3).
 *
 * READ-ONLY BY CONSTRUCTION. Every statement here is a `findMany` /
 * `findFirst` / `count`. §10 step 2 is "still zero writes", and the
 * simplest way to keep a promise like that is to have nowhere in the
 * module that could break it.
 */
import { db } from "../db";
import { ORDINARY_MEMBER_WHERE } from "@/lib/guest-membership";
import { withAliases } from "../member-aliases";
import { dayCommaTimeLabel, dayLabel, kickoffLabel, weekdayLabel } from "../i18n/dates";
import { cancelledMatchToMention } from "../cancelled-match-notice";
import { t } from "../i18n/t";
import type { Lang } from "../i18n/lang";
import { getOrgFeatures } from "../org-features";
import { loadReclaimUserIds } from "../squad-reclaim";
import { selectRegistrationMatch } from "../registration-match-select";
import { resolveTeamLabels } from "../team-labels";
import { SCORE_ASK_KIND, parseScoreAskKey, scoreSwapKey } from "./score-ask";
import { parseScoreAskNames } from "./score-sides";
import { loadSideNames } from "./load-side-names";
import { SCORE_CORRECTION_WINDOW_MS } from "./score-window";
import { totalPlayersFor } from "../format-switch";
import { guestNameAskKey, GUEST_NAME_ASK_KIND } from "../guest-name-ask";
import { decidePaymentSnapshot, type PaymentSnapshot } from "./payment-answer";
import type { RatingProgress } from "../rating-progress-answer";
import type { ClubSnapshot, PartnerAskView, SquadState } from "./types";
import { gamesOverlap } from "../partner-ask-rules";
import { bareWhatsAppId } from "../quoted-message";
import { loadPlayerNames } from "../player-display-name";
import { openSquadMinimum } from "../open-squad";

/** Statuses `selectRegistrationMatch` considers, plus COMPLETED so the
 *  "previous match still in flight" guard can see the whole picture. */
const LOOKBACK_DAYS = 30;

export async function loadSquadState(
  orgId: string,
  now: Date = new Date(),
  opts: {
    /** The WhatsApp ids the batch's replies quote (review of #612): a
     *  partner ask posted here under one of them is loaded whatever its
     *  age, so a reply to an old ask post is never read as an own-club IN. */
    quotedIds?: readonly string[];
  } = {},
): Promise<SquadState> {
  const features = await getOrgFeatures(orgId);

  const since = new Date(now.getTime() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const matches = await db.match.findMany({
    where: { activity: { orgId }, date: { gte: since } },
    select: {
      id: true,
      date: true,
      status: true,
      maxPlayers: true,
      teamLabels: true,
      activity: {
        select: {
          venue: true,
          minPlayers: true,
          sport: { select: { name: true, playersPerTeam: true, teamLabels: true } },
        },
      },
    },
    orderBy: { date: "asc" },
  });

  // Which match a write lands on is a PURE decision and it already has a
  // module (§13: "the pure-function core … the engine is built out of
  // these, not beside them"). The 2026-06-18 rollover incident — casual
  // "In"s landing on next week's empty match while this week was full —
  // is fixed here, once, for every path.
  const active = selectRegistrationMatch(
    matches.map((m) => ({ id: m.id, date: m.date, status: m.status })),
    now,
  );
  const match = active ? matches.find((m) => m.id === active.id)! : null;

  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { teamLabels: true },
  });

  const memberships = await db.membership.findMany({
    where: { orgId, leftAt: null },
    select: {
      role: true,
      // A guest stays on the roster (his game names and resolves him) and is
      // marked, so he is never counted as a registered member (#626 review).
      guestMatchId: true,
      user: { select: { id: true, name: true, phoneNumber: true } },
    },
  });

  // The printed line per member (player-display-name.ts, 2026-10-22): a
  // partner guest's club, an alias when User.name is empty. `name` stays
  // the plain User.name, which is what the pipeline matches people on.
  const shownNames = await loadPlayerNames(
    orgId,
    memberships.map((m) => m.user.id),
    features.language,
  );
  // The club's aliases ride on each member ("AH" is Abdul-Hafeez, FNF HQ
  // 2026-10-24): the engine's resolver matches people on them too.
  const roster = await withAliases(
    orgId,
    memberships.map((m) => ({
      userId: m.user.id,
      name: m.user.name ?? "",
      displayName: shownNames.get(m.user.id)?.display,
      isAdmin: m.role === "OWNER" || m.role === "ADMIN",
      hasPhone: !!m.user.phoneNumber,
      ...(m.guestMatchId ? { guest: true as const } : {}),
    })),
  );

  // The club's FORMER members, for who-is-who only (review of #574, round
  // 3): an organiser's "Oldham's back tonight" is the Oldham who left,
  // brought back, not a new Oldham beside him. Never resolved against here; see
  // `SquadState.formerMembers`. Only those with a name or an alias, and
  // never one an ORGANISER removed (only an organiser brings him back,
  // `removedByOrganiserAt`) nor a past guest of another club.
  const onRosterNow = new Set(roster.map((m) => m.userId));
  const formerRows = (
    (await db.membership.findMany({
      where: { orgId, leftAt: { not: null }, removedByOrganiserAt: null, ...ORDINARY_MEMBER_WHERE },
      select: { role: true, user: { select: { id: true, name: true, phoneNumber: true } } },
    })) ?? []
  ).filter((m) => m.user && !onRosterNow.has(m.user.id));
  const formerMembers = (
    await withAliases(
      orgId,
      formerRows.map((m) => ({
        userId: m.user.id,
        name: m.user.name ?? "",
        isAdmin: false,
        hasPhone: !!m.user.phoneNumber,
      })),
    )
  ).filter((m) => m.name || (m.aliases?.length ?? 0) > 0);

  const rows = match
    ? (
        await db.attendance.findMany({
          where: { matchId: match.id },
          select: { userId: true, status: true, position: true },
          orderBy: { position: "asc" },
        })
      ).map((a) => ({ userId: a.userId, status: a.status, position: a.position }))
    : [];

  // A row whose player is no longer a member (removed, or left the group,
  // before his place was taken off): print him by name, never as "a
  // player" (FNF, 2026-10-24). One read, only when there is such a row.
  // Not added to the roster: a former member is brought back only through
  // who-is-who (`formerMembers` above).
  const onRoster = new Set(roster.map((m) => m.userId));
  const offRosterIds = [...new Set(rows.map((r) => r.userId).filter((id) => !onRoster.has(id)))];
  const rowNames: Record<string, string> = {};
  if (offRosterIds.length > 0) {
    const names = await loadPlayerNames(orgId, offRosterIds, features.language);
    for (const [id, n] of names) rowNames[id] = n.display;
  }

  const benchIds = rows.filter((r) => r.status === "BENCH").map((r) => r.userId);

  // Slice 2b: in an organiser-pick club, who may take a free place back
  // ("sorry, wrong group, I'm in"). One read, only for such a club and
  // only when somebody on this match is DROPPED.
  const droppedIds = rows.filter((r) => r.status === "DROPPED").map((r) => r.userId);
  const reclaimUserIds =
    match && features.benchPickMode === "organiser" && droppedIds.length > 0
      ? await loadReclaimUserIds(match.id, droppedIds)
      : [];
  const offers = match
    ? await db.benchSlotOffer.findMany({
        where: { matchId: match.id, resolvedAt: null },
        select: { id: true, replacingUserId: true },
      })
    : [];

  const teams = match
    ? (
        await db.teamAssignment.findMany({
          where: { matchId: match.id },
          select: { userId: true, team: true },
          // INSERTION order, exactly as the shipped `show_teams_request`
          // path reads them (`route.ts:3709`: "so the re-post renders
          // the same players in the same order generate wrote them —
          // createMany writes red then yellow"). Without it Postgres
          // returns heap order, which changes after an UPDATE — i.e.
          // after exactly the manual admin swap `c408649` and corpus
          // case S19 exist to protect.
          orderBy: { id: "asc" },
        })
      ).map((t) => ({ userId: t.userId, team: t.team as "RED" | "YELLOW" }))
    : [];
  // AN OPEN SQUAD WITH A SHEET OUT (review of #623): the club ratings of
  // the squad, so a late IN joins the right side (`decideOpenSquadJoins`).
  // One read, only for such a club; the same ratings the balancer uses.
  const teamRatings =
    features.openSquad && teams.length > 0
      ? Object.fromEntries(
          await (await import("../team-generation")).clubRatingsFor(
            orgId,
            rows.filter((r) => r.status === "CONFIRMED").map((r) => r.userId),
          ),
        )
      : null;

  // THE LAST MATCH ACTUALLY PLAYED — see `SquadState.completedMatch`.
  //
  // The three statuses and the "kickoff + duration has passed" test are
  // the shipped score path's, copied deliberately (`route.ts:3471-3487`):
  // a match only becomes COMPLETED when somebody records a score, so
  // asking for COMPLETED alone would mean the FIRST score of every match
  // had nowhere to land. `take: 10` then `.find(ended)` is also its
  // shape — the ten most recent, the first that has finished.
  const completedCandidates = await db.match.findMany({
    where: {
      activity: { orgId },
      status: { in: ["TEAMS_GENERATED", "TEAMS_PUBLISHED", "COMPLETED"] },
      date: { lte: now },
    },
    select: {
      id: true,
      date: true,
      status: true,
      isHistorical: true,
      redScore: true,
      yellowScore: true,
      // For the score route (2026-10-07): the played match's OWN team
      // names and who was on which side. See `SquadState.completedMatch`.
      teamLabels: true,
      activity: { select: { matchDurationMins: true, sport: { select: { teamLabels: true } } } },
      attendances: { where: { status: "CONFIRMED" }, select: { userId: true } },
      teamAssignments: { select: { userId: true, team: true }, orderBy: { id: "asc" } },
    },
    orderBy: { date: "desc" },
    take: 10,
  });
  const completed =
    completedCandidates.find(
      (m) =>
        new Date(m.date.getTime() + m.activity.matchDurationMins * 60 * 1000).getTime() <=
        now.getTime(),
    ) ?? null;

  // Alternative formats the org has configured, for the options answer.
  // TOTALS across both teams — never per-team. That units confusion IS
  // the 2026-08-30 incident.
  const activities = await db.activity.findMany({
    where: { orgId, isActive: true },
    select: { sport: { select: { name: true, playersPerTeam: true } } },
  });
  const currentTotal = match?.maxPlayers ?? 0;
  // An open squad (open-squad.ts) has no format: no other format either.
  const smallerFormats = (features.openSquad ? [] : activities)
    .map((a) => ({
      sportName: a.sport.name,
      totalPlayers: totalPlayersFor(a.sport.playersPerTeam),
    }))
    .filter((f) => f.totalPlayers > 0 && f.totalPlayers < currentTotal);

  const guestAsked = match
    ? (
        await db.sentNotification.findMany({
          where: { kind: GUEST_NAME_ASK_KIND, matchId: match.id },
          select: { key: true },
        })
      )
        .map((s) => roster.find((r) => guestNameAskKey(match.id, r.userId) === s.key)?.userId)
        .filter((id): id is string => !!id)
    : [];

  // The scoreline MatchTime has asked about for the played match, if any
  // (`score-ask.ts`). One row per match at most; the newest wins. ONLY
  // for a match with no result: a question about a match that has one
  // is not a question any more, whoever left the row there.
  const scoreAskRow =
    completed && completed.redScore === null && completed.yellowScore === null
      ? await db.sentNotification.findFirst({
          where: { kind: SCORE_ASK_KIND, matchId: completed.id },
          orderBy: { createdAt: "desc" },
          select: { key: true, createdAt: true, targetUser: true, text: true },
        })
      : null;
  const scoreAsk = scoreAskRow ? parseScoreAskKey(scoreAskRow.key) : null;
  // The name that question asked about, when it was "Which team was
  // bibs?" (2026-11-17, `score-sides.ts`).
  const scoreAskNames = scoreAskRow ? parseScoreAskNames(scoreAskRow.text) : null;
  // What this club called the played match's sides: THIS match's own
  // names, and the newest earlier game's as a hint only (review of #620).
  // Never fails the state: a failed read is no names.
  const sideNameRows = completed
    ? await loadSideNames(orgId, completed.id).catch((err) => {
        console.error("[load-state] side names read failed:", err instanceof Error ? err.message : "failed");
        return null;
      })
    : null;
  const sideNames = sideNameRows?.own ?? null;
  const earlierSideNames = sideNameRows?.earlier ?? null;
  // Has this match's one bare "wrong way round" been used? Only asked
  // for a match that has a result: there is nothing to swap otherwise.
  const swapUsed =
    !!completed &&
    completed.redScore !== null &&
    completed.yellowScore !== null &&
    (await db.sentNotification.count({ where: { key: scoreSwapKey(completed.id) } })) > 0;
  // Another match of the club with a result, kicked off inside the
  // correction window. See `SquadState.completedMatch.earlierRecentResult`.
  const earlierRecentResult =
    !!completed &&
    completedCandidates.some(
      (m) =>
        m.id !== completed.id &&
        m.redScore !== null &&
        m.yellowScore !== null &&
        now.getTime() - m.date.getTime() <= SCORE_CORRECTION_WINDOW_MS,
    );

  const lastBotJob = await db.botJob.findFirst({
    where: { orgId, kind: "group" },
    select: { text: true },
    orderBy: { createdAt: "desc" },
  });

  // THE LANGUAGE DECIDES THE LABELS AND THE DATE WORDS, so it is read
  // before anything is formatted (design section 7.7). `features` was
  // loaded first, above, for exactly this reason.
  const lang = features.language;
  const [redLabel, yellowLabel] = match
    ? resolveTeamLabels(
        { teamLabels: match.teamLabels },
        org ? { teamLabels: org.teamLabels } : null,
        match.activity.sport,
        lang,
      )
    : resolveTeamLabels(null, null, null, lang);

  // PARTNER CLUBS' ASKS POSTED HERE (cross-club ask, slice S3): open ones,
  // and those closed in the last day, so a late reply to a closed ask is
  // still recognised as about it ("that place has gone"). Only asks whose
  // post's id came back can be matched by a reply. Read-only, one indexed
  // query; empty for every club no partner has asked. Never fails the
  // state: before the migration, nothing. Plus, whatever their age, the
  // asks whose posts this batch's replies quote (review of #612).
  const partnerAsks = await loadPartnerAskViews(orgId, now, opts.quotedIds ?? []);
  // Review L1: members playing for a partner club as a guest at a time
  // overlapping this club's active match. Empty for nearly every club.
  const guestElsewhere = match ? await loadGuestElsewhere(orgId, match.date, now) : {};
  // THIS WEEK'S MATCH, WHEN IT IS CANCELLED (2026-10-23, FNF): the squad
  // shown is then the next one, and the post says so first. From the rows
  // already loaded (30 days, every status); the window is the helper's.
  const cancelled = cancelledMatchToMention(matches, match ? { id: match.id, date: match.date } : null, now);
  // AN OPEN SQUAD (2026-11-17, open-squad.ts) has no places. What the
  // composer and the answers count to is the game's minimum, or the count
  // when it is above it, so "need N more" means "to play", nothing is ever
  // "full", and no count reads as more than the game can hold. The engine
  // never caps an open squad (`canTakeFreePlace`).
  const openMinimum =
    match && features.openSquad
      ? openSquadMinimum({ minPlayers: match.activity.minPlayers ?? null, playersPerTeam: match.activity.sport.playersPerTeam })
      : null;

  return {
    matchId: match?.id ?? null,
    maxPlayers: match
      ? openMinimum !== null
        ? Math.max(openMinimum, rows.filter((r) => r.status === "CONFIRMED").length)
        : match.maxPlayers
      : 0,
    ...(openMinimum !== null ? { openSquadMinimum: openMinimum } : {}),
    kickoffLabel: match ? kickoffLabel(lang, match.date) : t(lang).no_match_label,
    matchLabel: match ? dayCommaTimeLabel(lang, match.date) : null,
    matchKickoffAt: match ? match.date.toISOString() : null,
    matchCompleted: match?.status === "COMPLETED",
    matchDayName: match ? weekdayLabel(lang, match.date) : null,
    cancelledMatch: cancelled ? { id: cancelled.id, dayLabel: dayLabel(lang, cancelled.date) } : null,
    venue: match?.activity.venue ?? "",
    rows,
    roster,
    ...(formerMembers.length > 0 ? { formerMembers } : {}),
    ...(offRosterIds.length > 0 ? { rowNames } : {}),
    openOffers: offers.map((o) => ({
      id: o.id,
      replacingUserId: o.replacingUserId,
      offeredToUserIds: benchIds,
    })),
    teams,
    ...(teamRatings ? { teamRatings } : {}),
    teamLabels: [redLabel, yellowLabel],
    completedMatch: completed
      ? {
          id: completed.id,
          // Same format as the upcoming match's label, so the RESULT
          // answer can name the night it is talking about. See the field.
          kickoffLabel: kickoffLabel(lang, completed.date),
          status: completed.status as "TEAMS_GENERATED" | "TEAMS_PUBLISHED" | "COMPLETED",
          isHistorical: completed.isHistorical,
          redScore: completed.redScore,
          yellowScore: completed.yellowScore,
          participantUserIds: completed.attendances.map((a) => a.userId),
          kickoffAt: completed.date.toISOString(),
          teamLabels: resolveTeamLabels(
            { teamLabels: completed.teamLabels },
            org ? { teamLabels: org.teamLabels } : null,
            completed.activity.sport,
            lang,
          ),
          teams: completed.teamAssignments.map((t) => ({
            userId: t.userId,
            team: t.team as "RED" | "YELLOW",
          })),
          ...(scoreAsk && scoreAskRow
            ? {
                pendingScore: {
                  first: scoreAsk.first,
                  second: scoreAsk.second,
                  askedAt: scoreAskRow.createdAt.toISOString(),
                  askerUserId: scoreAskRow.targetUser ?? null,
                  ...(scoreAskNames ?? {}),
                },
              }
            : {}),
          ...(sideNames ? { sideNames } : {}),
          ...(earlierSideNames ? { earlierSideNames } : {}),
          earlierRecentResult,
          ...(swapUsed ? { swapUsed: true } : {}),
        }
      : null,
    lastBotPost: lastBotJob?.text ?? null,
    features: {
      attendance: features.attendance,
      paymentTracking: features.paymentTracking ?? false,
      statsQa: features.statsQa ?? false,
      reminders: features.reminders ?? false,
      // Already normalised to a shipped language by `getOrgFeatures`.
      language: features.language,
      benchPickMode: features.benchPickMode,
      listAnnouncer: features.listAnnouncer ?? "matchtime",
      momChosenBy: features.momChosenBy ?? "players",
      openSquad: features.openSquad === true,
    },
    reclaimUserIds,
    smallerFormats,
    guestAskedUserIds: guestAsked,
    partnerAsks,
    guestElsewhere,
    // NOT LOADED HERE, on purpose — see `SquadState.payments` and
    // `loadPaymentSnapshot` below. Everything else in this object is
    // read on every batch including the 69% that are banter; a payment
    // question is rare enough that its two extra reads belong behind a
    // topic check rather than in front of every joke.
    payments: null,
    // Nor this one, for the same reason — see `loadRatingProgressSnapshot`
    // below and `SquadState.ratingProgress`.
    ratingProgress: null,
  };
}

/**
 * THE SECOND TARGETED EXTRA READ — rating progress, and only when asked.
 *
 * Same shape, same three reasons, as `loadPaymentSnapshot` above: it is
 * four queries deep, it is asked for a handful of times a season, and
 * `compose.ts` cannot import Prisma so a lazy accessor on `SquadState`
 * is not available at all.
 *
 * It arrived on 2026-09-11, when `looksLikeRatingProgressRequest` was
 * deleted — two keyword tests ANDed over a whole body, the conjunction
 * shape behind the 2026-09-01 and 2026-09-10 incidents. The ask is now
 * `QuestionTopic.rating_progress` and this is where its answer comes
 * from.
 *
 * A THIN WRAPPER ON `loadRatingProgress`, deliberately: that function
 * has been the definition of "who has rated" since 2026-06-06 and is
 * what the DM surface still calls. Two selectors for one question is how
 * the group and the DM start disagreeing about the same club.
 */
export async function loadRatingProgressSnapshot(
  orgId: string,
  lang?: Lang | string | null,
): Promise<RatingProgress> {
  const { loadRatingProgress } = await import("../rating-progress");
  return loadRatingProgress(orgId, lang);
}

/**
 * THE ONE TARGETED EXTRA READ — payments, and only when asked.
 *
 * ── WHY IT IS NOT IN `loadSquadState` ────────────────────────────────
 * That function runs on EVERY batch. Sutton FC's own traffic is 69%
 * banter, and a payment question is a handful of messages a season.
 * Putting these reads in the loader would buy an answer nobody asked for
 * on every "haha" in the group.
 *
 * ── WHY IT IS NOT A LAZY ACCESSOR ON STATE ───────────────────────────
 * The obvious shape — `state.payments()` resolved inside the composer —
 * is not available. `compose.ts` must stay free of Prisma (its header
 * records why: the Playwright worker never loads it, and a static import
 * kills the corpus spec at load with an error nobody can read). A
 * function on `SquadState` that reaches the database would put Prisma
 * back on the composer's path the first time anyone called it.
 *
 * ── SO: LOAD AFTER EXTRACTION, PASS AS DATA ──────────────────────────
 * `answer-batch.ts` already loads state and THEN extracts, so by the
 * time ownership is decided it knows which topics are in the window. It
 * calls this once, only when a `payments` topic survived, and puts the
 * result on the state it hands to `decide()`. The engine stays a pure
 * function of one value; the composer stays a pure function of the
 * engine's result; the common path stays exactly as cheap as it was.
 *
 * TAKES THE MATCH RATHER THAN SELECTING ONE. The caller passes
 * `state.completedMatch` — the last match that ENDED — and
 * `decidePaymentSnapshot` narrows it to `COMPLETED && !isHistorical`.
 * A second selector here could disagree with the one the rest of the
 * request is using, which is the failure mode `answer-batch.ts`'s
 * `expectedMatchId` check exists for on the other match.
 */
export async function loadPaymentSnapshot(
  orgId: string,
  completedMatch: SquadState["completedMatch"],
): Promise<PaymentSnapshot> {
  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: {
      paymentTrackingEnabled: true,
      paymentCollectionEnabled: true,
      paymentHolderId: true,
    },
  });
  if (!org) {
    // An org row that cannot be found is the `ALL_OFF` case
    // `getOrgFeatures` already falls back to. "Not tracked" is the
    // honest answer and it is a refusal, not an empty list.
    return { kind: "not_tracked" };
  }
  if (!completedMatch) {
    return decidePaymentSnapshot({
      paymentTracking: org.paymentTrackingEnabled,
      paymentCollection: org.paymentCollectionEnabled,
      paymentHolderId: org.paymentHolderId,
      match: null,
    });
  }
  const row = await db.match.findUnique({
    where: { id: completedMatch.id },
    select: {
      paymentLinksReleasedAt: true,
      attendances: {
        // A free place (fee-waiver.ts) is not chargeable: it is neither
        // paid nor owing, so "who hasn't paid" never counts it. Unless it
        // was paid anyway: money moved, so it is a paid row.
        where: { status: "CONFIRMED", OR: [{ feeWaivedAt: null }, { paidAt: { not: null } }] },
        select: { userId: true, paidAt: true },
      },
      paymentCredits: { select: { count: true } },
    },
  });
  return decidePaymentSnapshot({
    paymentTracking: org.paymentTrackingEnabled,
    paymentCollection: org.paymentCollectionEnabled,
    paymentHolderId: org.paymentHolderId,
    match: row
      ? {
          kickoffLabel: completedMatch.kickoffLabel,
          status: completedMatch.status,
          isHistorical: completedMatch.isHistorical,
          paymentLinksReleasedAt: row.paymentLinksReleasedAt,
          confirmed: row.attendances.map((a) => ({ userId: a.userId, paid: a.paidAt !== null })),
          creditCount: row.paymentCredits.reduce((s, c) => s + c.count, 0),
        }
      : null,
  });
}


async function loadPartnerAskViews(orgId: string, now: Date, quotedIds: readonly string[] = []): Promise<PartnerAskView[]> {
  // The posts replies quote, as bare stanza ids: the stored id is the
  // serialised key ("true_<group>_<id>"), so it CONTAINS the bare one, and
  // `quotedPartnerAsk` then compares the two exactly.
  const quoted = [...new Set(quotedIds.map((id) => bareWhatsAppId(id)).filter((id): id is string => !!id))];
  try {
    const rows = await db.partnerAsk.findMany({
      where: {
        partnerOrgId: orgId,
        // An open ask whose post id has not come back is loaded too (review
        // M3), so a reply is never mistaken for an own-club IN meanwhile.
        OR: [
          { status: "posted" },
          // A picked guest's quoted OUT must still find the ask after it
          // filled, until its game is over (S4).
          { postWaMessageId: { not: null }, closesAt: { gte: now } },
          { postWaMessageId: { not: null }, closedAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
          // Review of #612: an ask of ANY age whose post a reply in this
          // batch quotes. Not open, so its writer answers "that place has
          // gone" and the club's own game is never touched.
          ...quoted.map((id) => ({ postWaMessageId: { contains: id } })),
        ],
      },
      select: { id: true, status: true, closesAt: true, postWaMessageId: true, askerOrgId: true, postedAt: true },
    });
    if (rows.length === 0) return [];
    // D5b (S5b): who has been asked "FNF or ours?" per open ask.
    const open = rows.filter((r) => r.status === "posted");
    const asked = open.length
      ? await db.sentNotification.findMany({
          where: { kind: "xask-which", OR: open.map((r) => ({ key: { startsWith: `xask:${r.id}:which:` } })) },
          select: { key: true },
        })
      : [];
    const askers = await db.organisation.findMany({ where: { id: { in: rows.map((r) => r.askerOrgId) } }, select: { id: true, name: true } });
    const nameOf = new Map(askers.map((o) => [o.id, o.name]));
    return rows.map((r) => ({
      askId: r.id,
      postWaMessageId: r.postWaMessageId ?? "",
      postIdKnown: !!r.postWaMessageId,
      askerName: nameOf.get(r.askerOrgId) ?? "",
      open: r.status === "posted" && now.getTime() < r.closesAt.getTime(),
      postedAt: r.postedAt ? r.postedAt.toISOString() : null,
      whichAskedUserIds: asked.filter((a) => a.key.startsWith(`xask:${r.id}:which:`)).map((a) => a.key.slice(`xask:${r.id}:which:`.length)),
    }));
  } catch (err) {
    console.error(`[load-state] org ${orgId}: partner asks not read:`, err instanceof Error ? err.message : "failed");
    return [];
  }
}

async function loadGuestElsewhere(orgId: string, kickoff: Date, now: Date): Promise<Record<string, { askerName: string }>> {
  try {
    const rows = await db.attendance.findMany({
      where: {
        status: { in: ["CONFIRMED", "BENCH"] },
        user: { memberships: { some: { orgId, leftAt: null, ...ORDINARY_MEMBER_WHERE } } },
        match: {
          status: { in: ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] },
          date: { gte: new Date(kickoff.getTime() - 24 * 3600_000), lte: new Date(kickoff.getTime() + 24 * 3600_000) },
          activity: { orgId: { not: orgId } },
        },
      },
      select: { userId: true, match: { select: { id: true, date: true, activity: { select: { orgId: true, matchDurationMins: true, org: { select: { name: true } } } } } } },
    });
    const out: Record<string, { askerName: string }> = {};
    for (const r of rows) {
      const guest = await db.membership.findUnique({
        where: { userId_orgId: { userId: r.userId, orgId: r.match.activity.orgId } },
        select: { guestMatchId: true, leftAt: true },
      });
      if (!guest || guest.leftAt || guest.guestMatchId !== r.match.id) continue;
      if (!gamesOverlap({ kickoff, durationMins: 60 }, { kickoff: r.match.date, durationMins: r.match.activity.matchDurationMins })) continue;
      out[r.userId] = { askerName: r.match.activity.org.name };
    }
    void now;
    return out;
  } catch {
    return {};
  }
}

/**
 * THE FIFTH TARGETED EXTRA READ — the club's setup, and only when asked
 * (2026-10-16, FNF HQ: "MatchTime who are the admins?").
 *
 * Read for a `club` question in the admin group, the same shape as the
 * payment read above: once, after extraction, passed down as data. The
 * admins themselves are already on the roster (`isAdmin`, OWNER or
 * ADMIN); this adds the money collector, the fee of the upcoming match
 * (`matchId`, its own fee, else its game's) and "Teams ready" as the
 * proposal scheduler reads it (`effectiveTeamsReadyTime`), so the answer
 * and the scheduler cannot disagree.
 */
export async function loadClubSnapshot(orgId: string, matchId: string | null): Promise<ClubSnapshot> {
  const [{ effectiveTeamsReadyTime }, { organisersAnnounce }] = await Promise.all([
    import("../team-proposal-rules"),
    import("../list-announcer"),
  ]);
  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { paymentHolderId: true, teamsReadyTime: true, listAnnouncer: true },
  });
  const collector = org?.paymentHolderId
    ? await db.user.findUnique({ where: { id: org.paymentHolderId }, select: { name: true } })
    : null;
  const match = matchId
    ? await db.match.findUnique({
        where: { id: matchId },
        select: { feePerPlayer: true, activity: { select: { feePerPlayer: true, feeSplitTotal: true } } },
      })
    : null;
  return {
    collectorName: collector?.name ?? null,
    feePerPlayer: match?.feePerPlayer ?? match?.activity.feePerPlayer ?? null,
    feeSplitTotal: match?.activity.feeSplitTotal ?? false,
    teamsReady: effectiveTeamsReadyTime(org?.teamsReadyTime, organisersAnnounce(org)),
  };
}
