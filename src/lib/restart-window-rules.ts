/**
 * THE PI AUTO-DEPLOY'S TWO QUESTIONS (2026-11-29). Pure, no database.
 *
 * `scripts/pi-autodeploy.sh` runs on the Raspberry Pi every five minutes.
 * When main has a change to the bot, it asks the app two things:
 *
 *   1. May the bot restart now? (GET /api/whatsapp/restart-window)
 *      Not while a live club has a match kicking off within the next
 *      2 hours, or one that kicked off within the last hour. That is when
 *      people are saying IN and OUT, the teams go out, and the post-match
 *      flows start; a restart then costs a club messages at the worst time.
 *      The Pi fails CLOSED: no answer means no restart.
 *
 *   2. Did the restarted bot come back? (GET /api/whatsapp/restart-health)
 *      The bot posts a heartbeat 15 seconds after it is connected and has
 *      read its clubs (`startBatchFlushTimer`), carrying the time its
 *      process started. A heartbeat whose `processStartedAt` is after the
 *      restart began is proof the new process connected and reached the
 *      app. None within about two minutes: the Pi rolls back.
 *
 * Window maths is on instants (Match.date is the UTC kickoff), so it is
 * right across the clock changes; London time is only used to NAME the
 * kickoff in the answer, for the Pi's log.
 */
import { formatLondon } from "./london-time";
import { isClubApproved } from "./club-approval-state";
import { isBillingPaused } from "./club-billing-rules";
import { isOrgLive } from "./org-lifecycle";

export const RESTART_HOLD_BEFORE_KICKOFF_MS = 2 * 60 * 60 * 1000;
export const RESTART_HOLD_AFTER_KICKOFF_MS = 60 * 60 * 1000;

export interface RestartWindowOrg {
  name: string;
  approvalStatus: string | null;
  dormantAt: Date | null;
  billingStatus: string | null;
  whatsappBotEnabled: boolean;
  whatsappGroupId: string | null;
}

export interface RestartWindowMatch {
  status: string;
  /** The kickoff instant. */
  date: Date;
  org: RestartWindowOrg;
}

export interface RestartHold {
  org: string;
  kickoff: string;
  /** e.g. "Sun 29 Nov 19:30", London wall clock. */
  kickoffLondon: string;
}

export interface RestartWindowDecision {
  allowed: boolean;
  holds: RestartHold[];
}

type Env = Record<string, string | undefined>;

/**
 * A club whose match can hold a restart: the clubs the Pi serves, i.e.
 * the same set as GET /api/whatsapp/orgs and the bot-health cron
 * (approved, not billing-paused, bot on, linked to a group), and not
 * dormant. Test and half-set-up clubs (draft, pending, rejected, muted,
 * unlinked) are left out exactly the way those club-wide jobs leave them
 * out: the Pi is not talking to them, so a restart cannot cost them a
 * message.
 */
export function isLiveClubForRestart(org: RestartWindowOrg, env: Env = process.env): boolean {
  if (!org.whatsappBotEnabled || !org.whatsappGroupId) return false;
  // isClubOperational's three axes, with the env passed through so the
  // billing half is testable.
  return isClubApproved(org) && isOrgLive(org) && !isBillingPaused(org, env);
}

/** The kickoffs that can hold a restart at `now`: [now - 1h, now + 2h]. */
export function restartWindowRange(now: Date): { from: Date; to: Date } {
  return {
    from: new Date(now.getTime() - RESTART_HOLD_AFTER_KICKOFF_MS),
    to: new Date(now.getTime() + RESTART_HOLD_BEFORE_KICKOFF_MS),
  };
}

export function restartWindowDecision(now: Date, matches: RestartWindowMatch[], env: Env = process.env): RestartWindowDecision {
  const { from, to } = restartWindowRange(now);
  const holds: RestartHold[] = [];
  for (const m of matches) {
    if (m.status === "CANCELLED") continue;
    const t = m.date.getTime();
    if (t < from.getTime() || t > to.getTime()) continue;
    if (!isLiveClubForRestart(m.org, env)) continue;
    holds.push({ org: m.org.name, kickoff: m.date.toISOString(), kickoffLondon: formatLondon(m.date, "EEE d MMM HH:mm") });
  }
  holds.sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  return { allowed: holds.length === 0, holds };
}

export interface RestartHealthDecision {
  healthy: boolean;
  /** false when there was nothing to check (no monitored clubs). */
  verified: boolean;
  expected: number;
  reported: number;
}

/**
 * `expected`: clubs the Pi monitors. `reported`: how many of them have a
 * heartbeat from a process that started at or after the restart.
 *
 * One is enough: it proves the new process is up, connected to WhatsApp
 * and reaching the app. Requiring every club would roll a good build back
 * because one group's report was slow. With no monitored club there is no
 * heartbeat to wait for, so the check cannot verify and does not roll back
 * (deploy-pi.sh has already proved exactly one process is running).
 */
export function restartHealthDecision(input: { expected: number; reported: number }): RestartHealthDecision {
  const { expected, reported } = input;
  if (expected === 0) return { healthy: true, verified: false, expected, reported };
  return { healthy: reported > 0, verified: true, expected, reported };
}
