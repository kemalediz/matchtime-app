/**
 * A CHANGE TO THE TEAMS AS THEY STAND, ASKED IN THE PLAYERS' GROUP
 * (2026-10-30, the "no string parsing" sweep).
 *
 * The teams extractor reads the message (router `balancer`, then
 * `extractForRoute`, the same pipeline the admin group uses since #468)
 * and returns `action: "swap"` with its facts. This module applies the two
 * shapes the players' group has always supported, from those facts and the
 * database, never from the words:
 *
 *   swapSides       the two whole teams swap over: every TeamAssignment
 *                   flips RED and YELLOW, same players, no rebalance (Kemal,
 *                   2026-06-09: "swap the colours and keep the same teams").
 *   two moves       "swap A and B": `planSwap` (team-slot-swap.ts) decides
 *                   from the attendance rows and the sheet: both playing
 *                   exchange sides; a confirmed player with no slot takes
 *                   the slot of a holder who is no longer playing; anything
 *                   else is refused with the reason.
 *   keep            people kept together and/or apart (2026-11-16, the
 *                   Vets: "keep Dan and Craig apart"): the fewest swaps that
 *                   meet them, by rating (`decideKeepChange`,
 *                   team-constraints.ts); what cannot be met is said.
 *
 * Any other change (one name, a named side, three or more names, a mix of
 * these with a group) is "unsupported": one line, nothing written.
 *
 * It writes TeamAssignment and nothing else: never attendance, never the
 * balancer.
 */
import { db } from "./db";
import { resolveTeamLabels } from "./team-labels";
import {
  buildColourSwapReply,
  buildSlotTransferReply,
  buildSwapDeferredReply,
  buildSwapRefusedReply,
  buildTeamSheet,
  buildTeamSwapReply,
  teamSheetNames,
} from "./group-copy";
import { isSwapSelfWord, planSwap, swapNotDoneWhy, type SwapCandidate } from "./team-slot-swap";
import { decideKeepChange } from "./team-constraints";
import { matchRatingsFor } from "./team-generation";
import { DEFAULT_SEED_RATING } from "./default-seed";
import type { PersonPicks } from "./pipeline/who-is-who";
import { t } from "./i18n/t";
import { loadPlayerNames } from "./player-display-name";

/** The slice of the teams extractor's facts this module reads. */
export interface PlayersSwapFacts {
  moves?: string[];
  swaps: Array<{ personRef: string; team: "RED" | "YELLOW" }>;
  pairings?: string[][];
  apart?: string[][];
  swapSides?: boolean;
}

export type PlayersSwapShape =
  | { kind: "swap-sides" }
  | { kind: "two-players"; a: string; b: string }
  /** People kept together and/or apart on the teams as they stand
   *  (2026-11-16): the fewest swaps that meet them (`decideKeepChange`). */
  | { kind: "keep"; together: string[][]; apart: string[][] }
  | { kind: "unsupported" };

/** PURE. Which of the supported changes the facts ask for. */
export function playersSwapShape(facts: PlayersSwapFacts): PlayersSwapShape {
  if (facts.swapSides === true) return { kind: "swap-sides" };
  const moves = (facts.moves ?? []).map((m) => m.trim()).filter(Boolean);
  const groups = (gs: string[][] | undefined) => (gs ?? []).map((g) => g.map((n) => n.trim()).filter(Boolean)).filter((g) => g.length >= 2);
  const together = groups(facts.pairings);
  const apart = groups(facts.apart);
  const grouped = together.length > 0 || apart.length > 0;
  if (facts.swaps.length === 0 && moves.length === 0 && grouped) return { kind: "keep", together, apart };
  const named = facts.swaps.length > 0 || (facts.pairings ?? []).some((g) => g.length > 0) || (facts.apart ?? []).some((g) => g.length > 0);
  if (!named && moves.length === 2) return { kind: "two-players", a: moves[0], b: moves[1] };
  return { kind: "unsupported" };
}

export type PlayersSwapResult =
  | { kind: "applied"; reply: string; logReason: string }
  | { kind: "refused"; reply: string; logReason: string }
  /** `why`: what stopped it, in plain words, for the unified answer that
   *  replaces the one line (`swapNotDoneWhy`, 2026-11-18). */
  | { kind: "unsupported"; logReason: string; why?: string };

const ACTIVE = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] as const;

async function loadMatch(orgId: string) {
  return db.match.findFirst({
    where: { activity: { orgId }, status: { in: [...ACTIVE] } },
    orderBy: { date: "asc" },
    include: {
      activity: {
        include: {
          sport: { select: { teamLabels: true } },
          org: { select: { teamLabels: true, language: true } },
        },
      },
      // EVERY attendance row, not only CONFIRMED: a DROPPED holder of a
      // stale slot must be found to hand that slot on (2026-09-08).
      attendances: { include: { user: { select: { id: true, name: true } } } },
      teamAssignments: { include: { user: { select: { id: true, name: true } } } },
    },
  });
}

/**
 * The team sheet as the swap replies print it: sheet order (`id: asc`),
 * and a holder who is no longer CONFIRMED shown as an open slot
 * (2026-09-29, `teamSheetNames`).
 */
export async function teamSheetNamesFor(matchId: string, orgId: string, lang: string | null | undefined): Promise<{ red: string[]; yellow: string[] }> {
  const [rows, playing] = await Promise.all([
    db.teamAssignment.findMany({
      where: { matchId },
      orderBy: { id: "asc" },
      select: { userId: true, team: true, user: { select: { name: true } } },
    }),
    db.attendance.findMany({ where: { matchId, status: "CONFIRMED" }, select: { userId: true } }),
  ]);
  // The printed name (player-display-name.ts): an alias or the WhatsApp
  // name he posts under for a member with no name (2026-11-03).
  const shown = await loadPlayerNames(orgId, rows.map((r) => r.userId), lang);
  return teamSheetNames(
    rows.map((r) => ({ userId: r.userId, team: r.team, name: shown.get(r.userId)?.display ?? r.user.name })),
    new Set(playing.map((p) => p.userId)),
    lang,
  );
}

/**
 * Apply a players'-group team change the teams extractor read as `swap`.
 * `sender` is the resolved sender ("me" in the facts is them).
 */
export async function applyPlayersGroupSwap(args: {
  orgId: string;
  facts: PlayersSwapFacts;
  sender: { userId: string; name: string } | null;
  /** Who the names are (who-is-who, read with the message). */
  people?: PersonPicks;
  /** Is the sender an organiser (OWNER or ADMIN)? Only the lines said when
   *  the teams are not made yet differ (T629). */
  organiser?: boolean;
}): Promise<PlayersSwapResult> {
  const shape = playersSwapShape(args.facts);
  if (shape.kind === "unsupported") {
    return {
      kind: "unsupported",
      logReason: "a change to the teams the players' group does not support (only two players, or the whole teams)",
      why: swapNotDoneWhy({ kind: "shape" }),
    };
  }
  const match = await loadMatch(args.orgId);
  const lang = match?.activity.org.language ?? null;
  if (shape.kind === "keep" && (!match || match.teamAssignments.length === 0)) {
    // Nothing is stored for later: the asker is told to say it with the build.
    return { kind: "refused", reply: args.organiser ? t(lang).teams_keep_not_made_organiser : t(lang).teams_keep_not_made, logReason: "keep together/apart: no teams yet; nothing stored" };
  }
  if (!match || match.teamAssignments.length === 0) {
    if (shape.kind === "swap-sides") {
      return {
        kind: "refused",
        reply: args.organiser ? t(lang).swap_refused_teams_not_generated_organiser : t(lang).swap_refused_teams_not_generated,
        logReason: "swap the teams over: no teams yet; nothing written",
      };
    }
    if (!match) return { kind: "unsupported", logReason: "swap: no upcoming match", why: swapNotDoneWhy({ kind: "no-match" }) };
  }
  const labels = resolveTeamLabels(match!, match!.activity.org, match!.activity.sport, lang);
  const sheet = async () => buildTeamSheet({ redLabel: labels[0], yellowLabel: labels[1], ...(await teamSheetNamesFor(match!.id, args.orgId, lang)) });

  if (shape.kind === "swap-sides") {
    // Flip every assignment in one transaction: same players, sides swapped.
    await db.$transaction(
      match!.teamAssignments.map((t) =>
        db.teamAssignment.update({ where: { id: t.id }, data: { team: t.team === "RED" ? "YELLOW" : "RED" } }),
      ),
    );
    return { kind: "applied", reply: buildColourSwapReply({ sheet: await sheet(), lang }), logReason: "the teams swapped over (every slot flipped, same players)" };
  }

  const m = match!;
  const teamOf = new Map(m.teamAssignments.map((t) => [t.userId, t.team]));
  const roster: SwapCandidate[] = [];
  for (const a of m.attendances) {
    if (!a.user.name) continue;
    roster.push({ userId: a.user.id, name: a.user.name, status: a.status, team: teamOf.get(a.user.id) ?? null });
  }
  // A slot holder with no attendance row at all (a hand-edited sheet).
  const seen = new Set(roster.map((r) => r.userId));
  for (const t of m.teamAssignments) {
    if (seen.has(t.userId) || !t.user.name) continue;
    roster.push({ userId: t.userId, name: t.user.name, status: "NONE", team: t.team });
  }

  if (shape.kind === "keep") {
    // "keep Dan and Craig apart" (2026-11-16): the fewest swaps that meet
    // the groups, by the ratings the teams were made on. Only the players
    // who change side are written, in one transaction.
    const slotIds = m.teamAssignments.map((a) => a.userId);
    const ratings = await matchRatingsFor(m.id, args.orgId, slotIds).catch(() => new Map<string, number>());
    const d = decideKeepChange({
      together: shape.together,
      apart: shape.apart,
      roster,
      sender: args.sender,
      people: args.people,
      rating: (id) => ratings.get(id) ?? DEFAULT_SEED_RATING,
      lang,
      organiser: args.organiser,
    });
    if (d.kind === "not-made" || d.kind === "refused") return { kind: "refused", reply: d.reply, logReason: d.logReason };
    // Already as asked: ✅ and the line. A group no swap could meet: said, no ✅.
    if (d.kind === "unchanged") return { kind: d.allMet ? "applied" : "refused", reply: d.reply, logReason: d.logReason };
    await db.$transaction(
      m.teamAssignments
        .filter((a) => d.changes.has(a.userId))
        .map((a) => db.teamAssignment.update({ where: { id: a.id }, data: { team: d.changes.get(a.userId)! } })),
    );
    return { kind: "applied", reply: `${d.lead}\n\n${await sheet()}`, logReason: d.logReason };
  }

  const plan = planSwap({ a: shape.a, b: shape.b }, roster, { sender: args.sender, teamsExist: m.teamAssignments.length > 0, people: args.people });
  if (plan.kind === "not-a-player-swap") {
    const self = isSwapSelfWord(shape.a) || isSwapSelfWord(shape.b);
    return {
      kind: "unsupported",
      logReason: `swap ${shape.a} and ${shape.b}: neither is a player of this match, or it is a substitution of the sender`,
      why: swapNotDoneWhy({ kind: self ? "self" : "no-player", a: shape.a, b: shape.b }),
    };
  }
  if (plan.kind === "refused") {
    return {
      kind: "refused",
      reply: buildSwapRefusedReply({ a: plan.a, b: plan.b, why: plan.why, lang, organiser: args.organiser }),
      logReason: `team-swap refused (${plan.why.reason}): ${plan.a} <-> ${plan.b}; nothing written`,
    };
  }
  const decision = plan.decision;
  if (decision.kind === "defer-no-teams") {
    return {
      kind: "applied",
      reply: buildSwapDeferredReply({ a: decision.a.name, b: decision.b.name, lang, organiser: args.organiser }),
      logReason: `team-swap deferred (no teams yet): ${decision.a.name} <-> ${decision.b.name}`,
    };
  }
  if (decision.kind === "team-swap") {
    await db.$transaction([
      db.teamAssignment.upsert({
        where: { matchId_userId: { matchId: m.id, userId: decision.a.userId } },
        create: { matchId: m.id, userId: decision.a.userId, team: decision.teamForA },
        update: { team: decision.teamForA },
      }),
      db.teamAssignment.upsert({
        where: { matchId_userId: { matchId: m.id, userId: decision.b.userId } },
        create: { matchId: m.id, userId: decision.b.userId, team: decision.teamForB },
        update: { team: decision.teamForB },
      }),
    ]);
    return {
      kind: "applied",
      reply: buildTeamSwapReply({ a: decision.a.name, b: decision.b.name, sheet: await sheet(), lang }),
      logReason: `team-swap applied: ${decision.a.name} <-> ${decision.b.name}`,
    };
  }
  // The replacement: one slot moves from a player who is not coming to a
  // confirmed player with none. Delete and upsert together, so the sheet is
  // never a player short nor two people in one seat. No attendance write.
  await db.$transaction([
    db.teamAssignment.delete({ where: { matchId_userId: { matchId: m.id, userId: decision.from.userId } } }),
    db.teamAssignment.upsert({
      where: { matchId_userId: { matchId: m.id, userId: decision.to.userId } },
      create: { matchId: m.id, userId: decision.to.userId, team: decision.team },
      update: { team: decision.team },
    }),
  ]);
  return {
    kind: "applied",
    reply: buildSlotTransferReply({
      to: decision.to.name,
      from: decision.from.name,
      teamLabel: decision.team === "RED" ? labels[0] : labels[1],
      sheet: await sheet(),
      lang,
    }),
    logReason: `team-slot-transfer applied: ${decision.from.name} (${decision.from.status}) -> ${decision.to.name} on ${decision.team}`,
  };
}
