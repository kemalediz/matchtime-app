/**
 * THE POOL ON THE MATCH PAGE AND IN THE SHORT-SQUAD NOTICE (slice L5a,
 * 2026-10-24). What a club's organisers see of the pool, and nothing more
 * (plan section 6): before asking, a BAND ("a few", "5+"), never a name, a
 * number, an area or a list; once offers are out, how many were asked and
 * how many said no, never who.
 *
 *   loadPoolPanel     the match page's pool tick: null when the pool is not
 *                     open for this club (the switch or its flag), so the
 *                     page is exactly as before for every club today.
 *   poolNoticeBand    the band for the short-squad notice's extra line, or
 *                     null when there is nothing to offer (closed, no venue,
 *                     nobody near, an ask already open, past the cut-off).
 */
import { db } from "../db";
import { PLAYER_ASK_VIA } from "./vocab";
import { loadPartnerAskSettings } from "../club-partnership";
import { PARTNER_ASK_CUTOFF_DEFAULT_HOURS } from "../club-partnership-rules";
import { askWindows } from "../partner-ask-rules";
import { findPoolCandidates } from "./candidates";
import { poolAskFill } from "./round";
import { nearBand, type PoolNearBand } from "./near-band";
import { offerCountsByReach } from "./near-miss";
import { reachableCount, type MatchGateRefusal } from "./matching-rules";

type Env = Record<string, string | undefined>;

export interface PoolPanelData {
  band: PoolNearBand;
  /** Why the pool cannot be asked for this match, when it cannot. */
  gate: Exclude<MatchGateRefusal, "pool-closed"> | null;
  /** The pool's open (or last) ask for this match. */
  /** `askedFurther`: of `asked`, those a little beyond their own limit
   *  (the further wave, `near-miss.ts`); 0 when none. */
  ask: { roundKey: string; status: string; asked: number; askedFurther: number; declined: number; wanted: number; placed: number } | null;
}

export async function loadPoolPanel(matchId: string, orgId: string, opts: { now?: Date; env?: Env } = {}): Promise<PoolPanelData | null> {
  const now = opts.now ?? new Date();
  const found = await findPoolCandidates(matchId, { now, env: opts.env });
  if (found.selection.gate === "pool-closed" || !found.ctx || found.ctx.orgId !== orgId) return null;
  // The club's own rounds only: a player's own approved request (via
  // "player", T606) is not a round the organisers asked for.
  const ask = await db.poolAsk.findFirst({
    where: { matchId, orgId, via: { not: PLAYER_ASK_VIA } },
    orderBy: { createdAt: "desc" },
    select: { id: true, roundId: true, status: true, places: true, offers: { select: { sentAt: true, outcome: true, wave: true } } },
  });
  const fill = ask ? await poolAskFill({ id: ask.id, roundId: ask.roundId, matchId, places: ask.places }) : null;
  return {
    band: nearBand(reachableCount(found.selection)),
    gate: found.selection.gate,
    ask: ask
      ? {
          roundKey: ask.roundId ?? ask.id,
          status: ask.status,
          asked: ask.offers.filter((o) => o.sentAt).length,
          askedFurther: offerCountsByReach(ask.offers).further,
          declined: ask.offers.filter((o) => o.outcome === "declined").length,
          wanted: fill?.wanted ?? ask.places,
          placed: fill?.placed ?? 0,
        }
      : null,
  };
}

export async function poolNoticeBand(orgId: string, match: { id: string; date: Date }, now: Date, env?: Env): Promise<PoolNearBand | null> {
  const settings = await loadPartnerAskSettings(orgId);
  if (now.getTime() >= askWindows(match.date, settings?.cutoffHours ?? PARTNER_ASK_CUTOFF_DEFAULT_HOURS).postBy.getTime()) return null;
  const panel = await loadPoolPanel(match.id, orgId, { now, env });
  if (!panel || panel.gate || panel.ask?.status === "open") return null;
  return panel.band === "none" ? null : panel.band;
}
