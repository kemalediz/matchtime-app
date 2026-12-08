/**
 * The help copy: "@Match Time help" and "how do I turn on the pool?", in
 * every group and by DM (`buildHelpReply`), and the feature-aware "how to
 * use me" block (`buildHowToUseMe`).
 *
 * The legacy in-group setup that lived here ("@MatchTime set up", the
 * OnboardingSession Q&A) was deleted on 2026-10-30: it was unreachable
 * with self-join on. New clubs join through self-join (group-add.ts).
 */
import { appUrl } from "./app-url";
import { t } from "./i18n/t";
import { buildBadgeHelp } from "./badge-help";
import type { PlayersHelpTopic } from "./pipeline/types";
import type { HelpClubFacts } from "./help-club-facts";
import { SETTINGS_PATH, helpTopicSettingsPath } from "./help-links";
import { settingInfo, type SettingInfoKey } from "./settings-info";
import type { Lang } from "./i18n/lang";
import { organisersAnnounce } from "./list-announcer";
import { guestGroupInviteCopy } from "./i18n/guest-group-invite";
import { isGuestGroupInviteEnabled } from "./guest-group-invite-flag";
import { nearMissCopy } from "./i18n/pool-near-miss";
import { POOL_NEAR_MISS_MAX_MILES, isPoolNearMissEnabled } from "./pool/near-miss";

/**
 * The feature-aware "how to use me" usage block, printed by "@Match Time
 * help" (`buildHelpReply`). Teaches the shipped
 * interaction contract in short, scannable WhatsApp-friendly lines:
 *
 *   - In/Out marks your OWN availability, no tag needed (attendance orgs).
 *   - Not sure? Say "maybe" and MatchTime DMs you ~24h before for a firm
 *     yes/no.
 *   - Tag *@Match Time* to make it DO/TELL something — only the enabled
 *     capabilities are listed.
 *   - It stays quiet otherwise (banter is safe).
 *   - Feature extras (MoM / ratings / reminders / payments) appear ONLY
 *     when their flag is on.
 *
 * Every line is gated on the relevant feature flag so a group never sees
 * instructions for something they didn't switch on. No raw phone numbers.
 */
export function buildHowToUseMe(
  features: {
    attendance: boolean;
    teamBalancing: boolean;
    momVoting: boolean;
    playerRating: boolean;
    statsQa: boolean;
    reminders: boolean;
    bench: boolean;
    paymentTracking: boolean;
    /** Stripe fee collection; a missing value reads as off. */
    paymentCollection?: boolean;
    /** The organisers share the list and teams; a missing value reads as off. */
    organisersAnnounce?: boolean;
    /** The organiser's "Want to collect match fees?" pointer while payments
     *  are off; a missing value reads as on. */
    feesNudge?: boolean;
  },
  lang: Lang | string = "en",
): string {
  // Every member has a profile page (2026-11-02), so the link is always given.
  return t(lang).onbHowToUseMe({ ...features, profileUrl: appUrl("/profile") });
}

// ── Help ("@Match Time help", "how do I turn on the pool?") ─────────────
//
// WHICH TOPIC is never read here (2026-10-28). The shared pipeline reads it
// in all three places: the router sends a help question to `question` (or
// HQ's `help`), and the question extractor's `how_it_works` names the
// topic (`QuestionFacts.feature`, `HELP_FEATURES`). The players' group
// (answer-batch.ts), the admin group (admin-group-question.ts) and DMs
// (dm-help.ts) then call `buildHelpReply` below with that topic. The regex
// topic reader that stood here (`parseHelpTopic`, `HELP_TOPIC_ALIASES`,
// `readHelpRequest`) is deleted: "how do I turn on the player pool?" has no
// keyword for a pattern to find, and people never type the phrase you
// expect (Kemal's rule, 2026-10-16).

/** A help topic the bot can explain: the list the question extractor
 *  names (`HELP_FEATURES`), but the admin group's own two, which the
 *  callers map first (`playersHelpTopic`, admin-group-help.ts). */
export type HelpTopic = PlayersHelpTopic;

/** The org-feature flag each flag-gated topic is behind. */
const HELP_TOPIC_FEATURE = {
  ratings: "playerRating",
  teams: "teamBalancing",
  mom: "momVoting",
  availability: "attendance",
  reminders: "reminders",
  payments: "paymentTracking",
} as const satisfies Record<string, keyof HelpFeatures>;
type FlagTopic = keyof typeof HELP_TOPIC_FEATURE;
const isFlagTopic = (tp: HelpTopic): tp is FlagTopic => tp in HELP_TOPIC_FEATURE;

/** The settings card each flag-gated topic is switched with
 *  (settings-info.ts), whose title the help quotes in the club's language. */
const HELP_TOPIC_SETTING: Record<FlagTopic, SettingInfoKey> = {
  availability: "attendance",
  teams: "teamBalancing",
  mom: "momVoting",
  ratings: "playerRating",
  reminders: "reminders",
  payments: "paymentCollection",
};

export type HelpFeatures = {
  attendance: boolean;
  teamBalancing: boolean;
  momVoting: boolean;
  playerRating: boolean;
  statsQa: boolean;
  reminders: boolean;
  bench: boolean;
  paymentTracking: boolean;
  /** Stripe fee collection. Optional: most callers only know the tracking
   *  flag, and a missing value reads as off. */
  paymentCollection?: boolean;
  /** The club's organisers share the list and the teams
   *  (`Organisation.listAnnouncer = "organisers"`, 2026-10-15). MatchTime
   *  then posts neither in the players' group, so the help offers neither.
   *  A missing value reads as off. */
  organisersAnnounce?: boolean;
  /** The organisers pick who fills an open place
   *  (`Organisation.benchPickMode = "organiser"`): no bench offer on a
   *  drop. A missing value reads as off. */
  organiserPicks?: boolean;
  /** The player pool (2026-10-28, help-club-facts.ts): the platform switch
   *  and the club's own flag. Missing: closed. */
  pool?: HelpClubFacts["pool"];
  /** Partner clubs (2026-10-28, help-club-facts.ts). Missing: none. */
  partners?: HelpClubFacts["partners"];
  /** The club plays as a monthly squad (`Organisation.squadMode =
   *  "monthly"`, 2026-11-03): the month's regulars are in every game and
   *  only a pay as you go player says IN. An organiser's "help
   *  availability" also says how a month starts from his list. A missing
   *  value reads as off. */
  monthly?: boolean;
  /** No squad limit (`Organisation.openSquad`, 2026-11-17, open-squad.ts):
   *  everyone who says IN plays, no bench, no number a side; "help
   *  availability" and "help teams" say so. A missing value reads as off. */
  openSquad?: boolean;
};

/** The help builder's view of a club's live flags. One mapping, so every
 *  place answers from the same facts. `club` adds the pool and partner
 *  clubs (`loadHelpClubFacts`); without it both read as off. */
export function helpFeaturesFrom(
  f: {
    attendance: boolean;
    teamBalancing: boolean;
    momVoting: boolean;
    playerRating: boolean;
    statsQa: boolean;
    reminders: boolean;
    bench: boolean;
    paymentTracking: boolean;
    paymentCollection: boolean;
    listAnnouncer?: string | null;
    benchPickMode?: string | null;
    squadMode?: string | null;
    openSquad?: boolean | null;
  },
  club?: HelpClubFacts,
): HelpFeatures {
  return {
    attendance: f.attendance,
    teamBalancing: f.teamBalancing,
    momVoting: f.momVoting,
    playerRating: f.playerRating,
    statsQa: f.statsQa,
    reminders: f.reminders,
    bench: f.bench,
    paymentTracking: f.paymentTracking,
    paymentCollection: f.paymentCollection,
    organisersAnnounce: organisersAnnounce(f),
    organiserPicks: f.benchPickMode === "organiser",
    monthly: f.squadMode === "monthly",
    ...(f.openSquad === true ? { openSquad: true } : {}),
    ...(club ? { pool: club.pool, partners: club.partners } : {}),
  };
}

// Stable order for the bare-help topic list.
const HELP_TOPIC_ORDER: HelpTopic[] = [
  "availability",
  "friend",
  "teams",
  "mom",
  "ratings",
  "badges",
  "reminders",
  "payments",
  "partners",
  "pool",
  "schedule",
  "settings",
];

/** Who a help answer is for (2026-09-30; 2026-10-28). A group reply is
 *  public, so it never carries a signed-in link. "group": the players'
 *  group, asked by a player (mixed readers: what affects players, plus a
 *  pointer for the admins when something is off). "admin": an organiser,
 *  in their DM (signed-in links), in the admin group or in the players'
 *  group (public links): how to switch each thing. "player": a player's
 *  DM, only what affects them. */
export type HelpAudience = "group" | "admin" | "player";

/** The admin pages a help answer can point at. "topic" is the asked
 *  topic's own settings card (help-links.ts). */
export type HelpAdminPage = "settings" | "topic" | "activities" | "blockBookings" | "bulk" | "matches";

const HELP_ADMIN_PAGE_PATH: Record<Exclude<HelpAdminPage, "topic">, string> = {
  settings: SETTINGS_PATH,
  activities: "/admin/activities",
  blockBookings: "/admin/block-bookings",
  bulk: "/admin/matches/bulk",
  matches: "/matches",
};

/** The path of an admin page, for this topic. */
export function helpAdminPagePath(page: HelpAdminPage, topic: HelpTopic | null): string {
  return page === "topic" ? helpTopicSettingsPath(topic) : HELP_ADMIN_PAGE_PATH[page];
}

export interface HelpContext {
  audience: HelpAudience;
  /** The URL for each admin page this answer names: the admin's own
   *  signed-in link in their DM. A missing page falls back to its public
   *  URL, which is what every group gets. */
  links?: Partial<Record<HelpAdminPage, string>>;
  /** "help badges <name>": the badge the question named (its label). */
  badgeQuery?: string;
  /** Answered by DM: "help teams" is typed without the tag. */
  dm?: boolean;
  /** Answered in the club's admin group (admin-group-help.ts), where some
   *  things are done by message that the players' copy says are not. */
  adminGroup?: boolean;
}

/** The admin pages a given answer links to, so a DM caller mints only the
 *  signed-in links it will actually send. */
export function helpPagesNeeded(topic: HelpTopic | null, audience: HelpAudience): HelpAdminPage[] {
  if (audience === "player" || topic === "badges") return [];
  if (topic === "schedule") return ["activities", "blockBookings", "bulk", "matches"];
  // The bare menu is the topic list alone (2026-11-10): no link to mint.
  if (topic === null) return [];
  return ["topic"];
}

function helpLink(ctx: HelpContext, page: HelpAdminPage, topic: HelpTopic | null): string {
  return ctx.links?.[page] ?? appUrl(helpAdminPagePath(page, topic));
}

/** Is the pool open for the club: THE ONE RULE, as help-club-facts.ts
 *  applied it (`poolOpenForClub`). */
function poolOn(features: HelpFeatures): boolean {
  return features.pool?.open === true;
}

/** Is partner asking on: an active partnership, the one switch (Kemal,
 *  2026-11-08; `partner-ask-rules.ts` `canAsk`). */
function partnersOn(features: HelpFeatures): boolean {
  return (features.partners?.active ?? 0) > 0;
}

function topicIsOn(topic: HelpTopic, features: HelpFeatures): boolean {
  if (topic === "schedule" || topic === "badges" || topic === "settings") return true;
  // The friend link works only while attendance is on (`decideThirdPartyIn`).
  if (topic === "friend") return features.attendance === true;
  if (topic === "pool") return poolOn(features);
  if (topic === "partners") return partnersOn(features);
  // Payments are on when the club collects match fees. Payment tracking
  // (the old payment poll) is hidden for now (2026-10-16): a club that
  // still has only that flag is shown how fee collection works and how to
  // switch it on, which is true of it, rather than an explainer of a
  // setting nobody can find.
  if (topic === "payments") return features.paymentCollection === true;
  return features[HELP_TOPIC_FEATURE[topic]] === true;
}

/** Can an organiser switch this topic on from the settings page now? The
 *  pool cannot while the platform switch is off (its card is hidden). */
function switchableOff(topic: HelpTopic, features: HelpFeatures): boolean {
  if (topicIsOn(topic, features)) return false;
  if (topic === "pool") return features.pool?.platformOpen === true;
  return true;
}

/** The topics switched off for this club that an organiser can switch on
 *  now, in menu order (2026-11-10, Kemal: "why it never mentions not used
 *  features such as payments"). */
export function helpTopicsOff(features: HelpFeatures): HelpTopic[] {
  return HELP_TOPIC_ORDER.filter((tp) => switchableOff(tp, features));
}

/** Every topic this club can ask about: on, or off and switchable on. A
 *  pool the platform has closed is neither. */
export function helpTopicsAskable(features: HelpFeatures): HelpTopic[] {
  return HELP_TOPIC_ORDER.filter((tp) => topicIsOn(tp, features) || switchableOff(tp, features));
}

/**
 * The help reply, in every group and by DM. ONE builder, so no two places
 * can disagree (2026-09-30). Every topic answers three things in a few
 * lines, in the club's language (2026-10-28): what it does, whether it is
 * on for this club now, and (for an organiser) how to switch it, with a
 * link straight to its card on the settings page (help-links.ts).
 *
 *   - topic === null (bare help): the topics, one line each (2026-11-10,
 *     Kemal: "display what help menu items are there with only one liner
 *     explanation for each"), under how to drill down ("help <topic>"),
 *     then "anything else". Every topic this club can ask about, off ones
 *     too. An organiser also gets the settings topic and "(off here)" on
 *     each topic not switched on. Everything else the old menus said is
 *     said by its topic.
 *   - a flag topic ON: its explainer and "it's on"; an organiser gets where
 *     to switch it off.
 *   - a flag topic OFF: that it is off, how it works, how to switch it on,
 *     worded for the audience.
 *   - partners, pool, settings: their own three-part answer
 *     (`onbHelpPartners`, `onbHelpPool`, `onbHelpSettings`).
 *
 * ORGANISERS MODE (2026-10-15, `features.organisersAnnounce`): the club's
 * organisers share the list and the teams, so nothing here offers a squad
 * post, a team sheet or team building in the players' group. "help teams"
 * says the organisers share them, whatever the team flag; availability and
 * reminders say where the list goes; the schedule's format switch says its
 * line-up goes to them. `features.organiserPicks` replaces the bench nudge
 * in "help availability".
 */
export function buildHelpReply(
  topic: HelpTopic | null,
  features: HelpFeatures,
  lang: Lang | string = "en",
  ctx: HelpContext = { audience: "group" },
): string {
  const s = t(lang);
  const admin = ctx.audience === "admin";
  const adminTail = (line: string) => (admin ? `\n\n${line}` : "");
  const organisers = features.organisersAnnounce === true;
  const picks = features.organiserPicks === true;
  const topicUrl = helpLink(ctx, "topic", topic);
  const title = (key: SettingInfoKey) => settingInfo(lang, key).title;

  // Only a DM drops the tag: in any group, the players' or the admin group,
  // an untagged "help badges" is ignored, whoever asks (review 2026-11-15).
  if (topic === "badges") return buildBadgeHelp(ctx.badgeQuery, lang, { dm: ctx.dm === true });
  if (topic === "schedule") {
    return s.onbHelpSchedule({
      audience: ctx.audience,
      activities: helpLink(ctx, "activities", topic),
      blockBookings: helpLink(ctx, "blockBookings", topic),
      bulk: helpLink(ctx, "bulk", topic),
      matches: helpLink(ctx, "matches", topic),
      ...(organisers ? { organisers: true } : {}),
      ...(ctx.adminGroup ? { adminGroup: true } : {}),
    });
  }
  if (topic === "settings") return s.onbHelpSettings({ audience: ctx.audience, url: topicUrl });
  if (topic === "partners") {
    const body = s.onbHelpPartners({
      audience: ctx.audience,
      active: features.partners?.active ?? 0,
      url: topicUrl,
    });
    // A guest who played joining the group (Kemal, 8 Dec 2026), while live.
    if (!isGuestGroupInviteEnabled()) return body;
    const g = guestGroupInviteCopy(lang);
    return `${body}

${admin ? g.help_admin : g.help_player}`;
  }
  if (topic === "pool") {
    const body = s.onbHelpPool({
      audience: ctx.audience,
      platformOpen: features.pool?.platformOpen === true,
      clubFlag: features.pool?.clubFlag === true,
      open: poolOn(features),
      url: topicUrl,
      poolLabel: title("playerPool"),
    });
    // Games a little beyond a player's own limit (Kemal, 8 Dec 2026), while live.
    if (!isPoolNearMissEnabled()) return body;
    const n = nearMissCopy(lang);
    return `${body}

${admin ? n.help_admin({ max: POOL_NEAR_MISS_MAX_MILES }) : n.help_player({ max: POOL_NEAR_MISS_MAX_MILES })}`;
  }
  if (topic === "friend") {
    // The friend link (#488): its own topic since 2026-10-31. Organisers
    // mode and organiser picks change nothing about it; an organiser also
    // hears that his own add is direct (D1). It has no switch of its own:
    // with attendance off it works nowhere, so the answer says so and how
    // attendance is switched on, like any flag topic that is off.
    const body =
      s.onbHelpFriend({ fees: features.paymentCollection === true, ...(features.openSquad ? { openSquad: true } : {}) }) + adminTail(s.onbHelpFriendLinkOrganiser);
    if (topicIsOn(topic, features)) return body;
    const switchOn = s.onbHelpSwitchOn({
      topic: "availability",
      audience: ctx.audience,
      url: topicUrl,
      word: s.onbHelpTopicWord({ topic }),
      label: title("attendance"),
    });
    return `${s.onbHelpOffLead()}\n\n${body}\n\n${switchOn}`;
  }
  if (topic && isFlagTopic(topic)) {
    if (organisers && topic === "teams") {
      return s.onbHelpOrganisersExplainer({ topic, organiserPicks: picks }) + adminTail(s.onbHelpAdminSettings({ url: topicUrl }));
    }
    // A monthly squad (2026-11-03): the month's regulars are in every game,
    // so the weekly "say In or Out for the next game" is not how it works.
    // No squad limit (2026-11-17): everyone who says IN plays, no bench;
    // the teams are whoever is in, split evenly (open-squad.ts).
    const openSquad = features.openSquad === true;
    const base =
      organisers && (topic === "availability" || topic === "reminders")
        ? s.onbHelpOrganisersExplainer({ topic, organiserPicks: picks })
        : topic === "availability" && openSquad
          ? s.onbHelpAvailabilityOpenSquad({ monthly: features.monthly === true })
          : topic === "availability" && features.monthly === true
            ? s.onbHelpAvailabilityMonthly
            : topic === "availability" && picks
              ? s.onbHelpAvailabilityOrganiserPicks
              : topic === "teams" && openSquad
                ? `${s.onbHelpExplainer({ topic })}\n${s.onbHelpTeamsOpenSquad}`
                : s.onbHelpExplainer({ topic });
    // The friend link (#488, 2026-10-31) is part of saying who plays: a
    // player's friend joins by his own link (friend-link/rules.ts); an
    // organiser's add stays direct (D1).
    const explainer =
      topic === "availability"
        ? `${base}\n${s.onbHelpFriendLink(openSquad ? { openSquad: true } : {})}${admin ? ` ${s.onbHelpFriendLinkOrganiser}` : ""}${admin && features.monthly ? `\n\n${s.onbHelpMonthListOrganiser}` : ""}` +
          // DM the people a message tagged (2026-11-09, named-invite.ts).
          (admin ? `\n${s.onbHelpDmTaggedOrganiser}` : "") +
          // No squad limit by tagging (2026-11-17): told only while it is
          // on (how to put a limit back), and to a club that has never
          // had a bench line of its own it would be noise otherwise.
          (admin && openSquad ? `\n${s.onbHelpOpenSquadOrganiser({ on: true })}` : "")
        : base;
    if (topicIsOn(topic, features)) {
      return `${explainer}\n\n${s.onbHelpOnStatus({ audience: ctx.audience, url: topicUrl })}`;
    }
    const body = topic === "payments" ? s.onbHelpPaymentsOff() : explainer;
    const switchOn = s.onbHelpSwitchOn({
      topic,
      audience: ctx.audience,
      url: topicUrl,
      word: s.onbHelpTopicWord({ topic }),
      label: title(HELP_TOPIC_SETTING[topic]),
    });
    return `${s.onbHelpOffLead()}\n\n${body}\n\n${switchOn}`;
  }

  // Bare help: the topics, one line each (Kemal, 2026-11-10: "only one
  // liner explanation for each"). An organiser gets every topic this club
  // can ask about, off ones too, marked "(off here)", and the settings
  // topic: each says how to switch it on when asked. A player, in the group
  // or by DM, gets only what is switched on for the club (Kemal,
  // 2026-11-15): nothing to read about that his club does not use.
  const off = new Set(admin ? helpTopicsOff(features) : []);
  const listed = (admin ? helpTopicsAskable(features) : HELP_TOPIC_ORDER.filter((tp) => topicIsOn(tp, features)))
    .filter((tp) => tp !== "settings" || admin);
  const topics = listed.map((tp) => (off.has(tp) ? { topic: tp, off: true } : { topic: tp }));
  return s.onbHelpMenu({
    topics,
    exampleTopic: menuExample(listed, features, ctx.dm === true),
    ...(features.monthly ? { monthly: true } : {}),
    ...(ctx.dm ? { dm: true } : {}),
  });
}

/** The topic the menu's "e.g. help <topic>" names: one that is on for the
 *  club (review 2026-11-15). Teams in a group and payments by DM, as
 *  before, when on; otherwise the first topic listed that is on (badges
 *  and the schedule always are). */
function menuExample(listed: readonly HelpTopic[], features: HelpFeatures, dm: boolean): HelpTopic {
  const preferred: HelpTopic = dm ? "payments" : "teams";
  const on = listed.filter((tp) => topicIsOn(tp, features));
  return on.includes(preferred) ? preferred : (on[0] ?? "badges");
}
