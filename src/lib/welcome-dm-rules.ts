/**
 * THE NEW PLAYER WELCOME DM, THE RULES (Kemal, approved 10 Dec 2026 22:08;
 * the mock-up board "New player welcome DM"). PURE: no database, no clock,
 * no model. The flow is `welcome-dm.ts`.
 *
 * When a player joins a club's players' group for the first time,
 * MatchTime DMs him once how the group works: one line per feature the
 * club has switched on, nothing about features that are off.
 *
 * THE LINES come from the same input the group hello is built from
 * (`helloInputFromOrg`, group-hello.ts), so the two can never disagree
 * about what a club does; the shared readings (`helloRatingsOn`,
 * `helloOrganisersShare`, `signsUpEachWeek`) live there. Unlike the hello,
 * a feature that is off has no line at all (no "optional" tag): this is a
 * player's own guide, not the club's menu.
 *
 * WHO (`welcomeDmDecision`): a first-time joiner (a brand-new number, or a
 * known user's first membership here, a guest made a member included),
 * never a member coming back after leaving, never a later sighting of an
 * active member, never an organiser (owner or admin), never without a
 * phone. Once per player per club, ever (`welcomeDmKey`, a unique
 * `SentNotification` key written with the job).
 *
 * WHEN (`welcomeDmSendAfter`): a join between 22:00 and 08:00 London waits
 * until 08:00, whatever the club's quiet hours (`WELCOME_DM_QUIET_HOURS`).
 */
import { t } from "./i18n/t";
import { welcomeDmCopy } from "./i18n/welcome-dm";
import { helloOrganisersShare, helloRatingsOn, signsUpEachWeek, type GroupHelloInput, type HelloDayTime } from "./group-hello";
import { BENCH_THIN_BELOW } from "./scheduler-copy";
import { WELCOME_DM_QUIET_HOURS, messageHoursSendAfter } from "./message-hours";

/** One active weekly game of the club (Activity name and "HH:mm"). */
export interface WelcomeGame {
  name: string;
  time: string;
}

export interface WelcomeDmInput {
  /** The group hello's input for this club (`helloInputFromOrg`). */
  hello: GroupHelloInput;
  club: string;
  /** The player's first name, or null. */
  player: string | null;
  /** The club's active games: one names it in the opener, several or none
   *  read as "this group's games". */
  games: WelcomeGame[];
}

/** The welcome, in the club's language. */
export function composeWelcomeDm(input: WelcomeDmInput): string {
  const w = welcomeDmCopy(input.hello.lang);
  const s = t(input.hello.lang);
  const c = input.hello.settings;
  const monthly = c.squadMode === "monthly";
  const rolling = c.rollingSquad && !monthly;
  const share = helloOrganisersShare(c);
  const dayTime = (v: HelloDayTime) => ({ day: s.wd_weekday({ dow: v.day }), time: v.time });
  const lines: string[] = [];

  if (c.attendance) {
    // ✅ Playing: the squad type's sentence, the reacts, and the maybe.
    const head = monthly
      ? w.playing_monthly({ organisersPick: c.organisersPick })
      : rolling
        ? w.playing_rolling({ organisersPick: c.organisersPick })
        : signsUpEachWeek(c)
          ? w.playing_weekly
          : w.playing_from_list;
    const parts = [head, w.reacts({ bench: c.bench || c.organisersPick })];
    if (!monthly && !c.squadFromList) parts.push(w.maybe);
    lines.push(parts.join(" "));

    // 🪑 Bench: a monthly club's is in its playing sentence.
    if (!monthly) {
      if (c.organisersPick) lines.push(w.bench_organiser);
      else if (c.bench) lines.push(w.bench);
    }
  }

  // 📋 The list, and ⚖️ the teams.
  if (share.list || share.teams) {
    lines.push(w.organisers_share(share));
  } else if (c.attendance) {
    // The daily 17:00 update goes out unless the club has a weekly rhythm
    // (a drop-out deadline AND a list time: daily-update-rules.ts; the
    // scheduler's `weeklyRhythmQuietDay` applies to monthly clubs too).
    const weeklyRhythm = !!c.dropOutDeadline && !!c.listPublish;
    // A monthly club's weekly deadline and final list are never posted
    // (the scheduler skips the final list for a month's game; the group
    // hello leaves both out), so they are not promised.
    const parts = [
      weeklyRhythm ? null : w.list_daily({ thin: BENCH_THIN_BELOW }),
      !monthly && c.dropOutDeadline ? w.list_deadline(dayTime(c.dropOutDeadline)) : null,
      !monthly && c.listPublish ? w.list_final(dayTime(c.listPublish)) : null,
    ].filter((x): x is string => !!x);
    // A clause after the heading starts lower case, as the board's lines do.
    if (parts.length > 0) lines.push(`${w.list_head} ${w.lead(parts.join(" "))}`);
  }
  if (c.teamBalancing && !share.teams) lines.push(w.teams);

  // ⭐ Ratings and 🏆 Man of the Match. The players' vote is on the rating
  // link, so it needs the rating DMs; the organisers' pick does not.
  const ratings = helloRatingsOn(c);
  const playersVote = c.momVoting && c.momByOrganisers !== true && ratings;
  if (ratings) lines.push(playersVote ? w.ratings_and_mom : w.ratings);
  if (c.momVoting && c.momByOrganisers === true) lines.push(w.mom_organisers);

  // 💷 Pay links: a weekly club that can be charged (`helloInputFromOrg`).
  if (!monthly && c.payLinks !== "off") lines.push(w.fees({ mode: c.payLinks }));
  // 👥 The friend link needs In and Out tracking (friend-link/rules.ts).
  if (c.attendance) lines.push(w.friend);
  if (c.reminders) lines.push(w.remind);

  const game = input.games.length === 1 ? input.games[0] : null;
  return [w.opener({ club: input.club, player: input.player, game }), lines.join("\n"), c.attendance ? w.help : w.help_tag_only].join(
    "\n\n",
  );
}

// ── Who gets it ──────────────────────────────────────────────────────

/** What the join did to the membership (group-join's own reading). */
export type WelcomeJoin = "new" | "first" | "rejoined" | "already-active";

export type WelcomeDmSkip = "rejoined" | "already-active" | "organiser" | "superadmin" | "no-phone";

const isOrganiserRole = (role: string | null | undefined) => role === "OWNER" || role === "ADMIN";

export function welcomeDmDecision(a: {
  join: WelcomeJoin;
  /** The joiner's membership role in this club. */
  role: string | null | undefined;
  hasPhone: boolean;
  /** `User.isSuperadmin`: a MatchTime operator, never welcomed. */
  superadmin?: boolean;
}): { send: true } | { send: false; skip: WelcomeDmSkip } {
  if (a.join === "rejoined") return { send: false, skip: "rejoined" };
  if (a.join === "already-active") return { send: false, skip: "already-active" };
  if (isOrganiserRole(a.role)) return { send: false, skip: "organiser" };
  if (a.superadmin === true) return { send: false, skip: "superadmin" };
  if (!a.hasPhone) return { send: false, skip: "no-phone" };
  return { send: true };
}

/**
 * THE SEND-TIME CHECK (review, 10 Dec 2026). A welcome held overnight goes
 * at 08:00 only if he is still an ordinary active member then: one who left
 * the group, was made an organiser, or is a superadmin is dropped (the
 * unsent job deleted, `welcomeJobVerdicts` in welcome-dm.ts).
 */
export function welcomeJobVerdict(a: {
  membership: { role: string; leftAt: Date | null } | null;
  superadmin: boolean;
}): "send" | "drop" {
  if (!a.membership || a.membership.leftAt) return "drop";
  if (isOrganiserRole(a.membership.role) || a.superadmin) return "drop";
  return "send";
}

/** The club and the person a queued welcome is about (its `aboutKey`,
 *  `welcomeDmKey`), or null for any other job. */
export function parseWelcomeAboutKey(key: string | null | undefined): { orgId: string; userId: string } | null {
  if (!key || !key.startsWith(`${WELCOME_DM_KIND}:`)) return null;
  const [orgId, userId, ...rest] = key.slice(WELCOME_DM_KIND.length + 1).split(":");
  return orgId && userId && rest.length === 0 ? { orgId, userId } : null;
}

/**
 * NEVER A BLAST. More than this many first-time joiners at once (in one
 * join event, or in one participant read) look like a bulk add or a
 * backfill, not people joining: nobody from it is welcomed (logged).
 */
export const WELCOME_BATCH_MAX = 3;

/** One group-join event (review, 10 Dec 2026). */
export function joinEventMayWelcome(firstJoins: number): boolean {
  return firstJoins > 0 && firstJoins <= WELCOME_BATCH_MAX;
}

/**
 * THE SWEEP (sync-participants) sees a join whose event was missed, but a
 * roster read is not always joins: a club's first read imports everybody
 * already in the group, and a read after a long gap, or numbers that newly
 * resolve from @lid, can bring in people who have been there for weeks. So
 * the sweep welcomes only when the club's PREVIOUS successful read was
 * within the last `WELCOME_SWEEP_FRESH_DAYS` days (whoever it finds joined
 * since then), and a handful at most. The route also leaves out anyone the
 * read itself created (review, 10 Dec 2026).
 */
export const WELCOME_SWEEP_FRESH_DAYS = 7;

export function sweepMayWelcome(a: { lastSweepAt: Date | null | undefined; now: Date; firstJoins: number }): boolean {
  if (!a.lastSweepAt) return false;
  if (a.now.getTime() - a.lastSweepAt.getTime() > WELCOME_SWEEP_FRESH_DAYS * 24 * 60 * 60 * 1000) return false;
  return a.firstJoins > 0 && a.firstJoins <= WELCOME_BATCH_MAX;
}

// ── Once, and when ───────────────────────────────────────────────────

export const WELCOME_DM_KIND = "welcome-dm";

/** The once-ever marker (`SentNotification.key`): the club and the person. */
export function welcomeDmKey(orgId: string, userId: string): string {
  return `${WELCOME_DM_KIND}:${orgId}:${userId}`;
}

/** Null: send at once. Else 08:00 London, for a join from 22:00 to 08:00. */
export function welcomeDmSendAfter(now: Date): Date | null {
  return messageHoursSendAfter(now, WELCOME_DM_QUIET_HOURS);
}
