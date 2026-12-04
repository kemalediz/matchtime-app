/**
 * TEAMS PROPOSED AND APPROVED IN A CLUB'S ADMIN GROUP (2026-10-14).
 *
 * Why: FNF wants MatchTime to pick balanced teams, but its admins reveal
 * the teams themselves, as a graphic, in another group. So the teams are
 * proposed to the admins in the club's linked admin group, changed there,
 * and approved there.
 *
 * WHAT ADMINS ASK in the admin group, in their own words, English or
 * Turkish (2026-10-16): read by the SHARED pipeline, the router's
 * `balancer` route and the teams extractor, in `admin-group-understand.ts`,
 * which hands this file a `TeamCommand`:
 *
 *   show       the teams as they stand; built first if none
 *   reshuffle  build new teams (asks for YES again), keeping anyone put
 *              on a side or put together
 *   change     the teams as they stand, as ONE change with any number of
 *              names (2026-10-29): people change side as said, the two
 *              teams swap over, or people go to a side or together, which
 *              moves the fewest players and keeps the sides even (the one
 *              sent back is the one that keeps the ratings closest); with
 *              no teams yet, a side or a pair is a build that keeps them
 *   suggest    "Recommend swaps": the swap that evens the ratings most,
 *              made on proposed teams (YES still needed), only said on
 *              final ones
 *
 * A YES that approves them goes through the safe-YES rule first
 * (`admin-group-confirm-rules.ts`), then `answerTeamsYes`.
 *
 * BUILDING TEAMS NEEDS THE TAG (Kemal, 2026-10-30: "when clear
 * instructions such as generate or regenerate teams with Matchtime tag not
 * given, it should never take any action"). reshuffle, and show or a side
 * or a pair while there are no teams, build teams: only when the message is
 * addressed to MatchTime by fact, the Pi's mention flag or a WhatsApp reply
 * to MatchTime's own message (`addressed`). Otherwise nothing is done and
 * nothing is said ("teams-not-asked"): organisers talk about the teams all
 * the time. A single change to teams that exist is not a build.
 *
 * AN EARLIER SET OF TEAMS (2026-10-30, FNF HQ): every sheet posted here is
 * kept (`team-sheet-history.ts`); "restore" brings back the one a reply
 * quotes, "set" makes a pasted sheet the teams. Both only after every fact
 * holds (`checkSheetFacts`), and both as a proposal needing YES, except a
 * tagged "set" where the organisers announce (T452, below).
 *
 * THE ORGANISERS' OWN TEAMS, POSTED UNTAGGED (Kemal, 2026-11-27: "this
 * group is manually doing the teams, not using MT"). FNF's admins write the
 * night's two teams in HQ to each other, untagged. The teams extractor reads
 * an organiser's untagged message (`hq-teams-posted.ts`) and, when it writes
 * out both teams, `setPostedTeams` makes them the teams: the same checks as
 * a pasted sheet (every name placed on ONE confirmed player by who-is-who,
 * nobody twice, every confirmed player on a side, the sides even), then the
 * same write, and the teams are the ones in force, approved by the
 * organiser who sent them, as their YES would. Nothing is said or posted
 * anywhere, and no YES is asked. Anything that does not hold writes
 * nothing (logged, ids and counts): a half-applied sheet would be wrong
 * teams nobody asked for. A later posted sheet replaces an earlier one, up
 * to kick-off. The same sheet pasted with a tag (T452, Kemal 4 Dec 11:44:
 * "no point saying or asking if it is final or not") does the same and
 * gets one short reply, "Teams updated.".
 *
 * NO TEAM SHEET PICTURE ON ITS OWN (Kemal, 2026-10-30: "it can only be
 * generated when they tag matchtime while asking to generate"). Neither the
 * approval nor a later change draws one; the graphics route does, when
 * asked (`admin-group-graphics.ts`).
 *
 * Every change reposts the teams in the admin group. Names are placed on
 * the players on the teams by the club's own rules (`nameCandidates`); an
 * unknown or ambiguous name gets one short line and changes nothing, the
 * rest of the same change included.
 *
 * "TEAMS READY". A club setting, a London time on match day or "off";
 * not set, it is 10:00 when the organisers announce the list and teams
 * and off otherwise. From that time until kickoff the due-posts poll
 * (`teamProposalJobs`, one hook in `bot-scheduler.ts`) builds the teams,
 * once, with the shared generator, if the squad is full enough to balance
 * (the balancer's own minimum, two full sides), and posts the proposal in
 * the admin group. Nobody approved by kickoff minus 2 hours: one reminder.
 * After approval, a change in the teams (a drop-out, a replacement
 * inheriting the dropped player's slot through `team-slot-fill.ts`, a
 * change on the website) is told to the admin group once.
 *
 * ONE QUESTION AT A TIME (decided 2026-10-14). Teams and a pasted list
 * are never both waiting for YES:
 *
 *   - posting teams for approval supersedes a pasted squad list still
 *     waiting for YES (the reply says the list was not applied);
 *   - a pasted list asked about after the teams sets the teams aside, so
 *     the next YES applies the list, never the teams (the reply says the
 *     teams still need approving; "teams" asks again).
 *
 * The reply to every YES names what it did ("Teams are final." or
 * "Done: ..." for a list). A pick round's own YES (organiser pick) is read
 * before both, as it always was.
 *
 * NOTHING IN THE PLAYERS' GROUP while the organisers announce the list and
 * teams (`Organisation.listAnnouncer = "organisers"`, list-announcer.ts,
 * read through `loadOrganisersAnnounce`). When they do not,
 * YES posts the final teams in the players' group, once. Nothing here ever
 * posts in the players' group on its own initiative.
 *
 * THE GAME JUST PLAYED (Kemal, 2026-11-10). On match day after kickoff,
 * once the game is completed, showing or changing the teams, and a
 * replacement read in HQ ("put Luca in for CJ", `replaceOnPlayedGame`),
 * are for that game (`played-game-rules.ts`): its teams are final, no YES
 * is asked, and nothing is posted in the players' group. New teams are
 * for the next game, as before.
 *
 * NO AUTHORISATION LIVES HERE. `admin-group.ts` proves the sender is an
 * owner or admin of the club first; the scheduler acts for the club.
 * Logs carry ids and counts only.
 */
import { db } from "./db";
import { generateTeamsForMatch, matchRatingsFor, type GenerateTeamsOptions, type GenerateTeamsResult } from "./team-generation";
import { formatTeamsPost } from "./group-copy";
import { resolveTeamLabels } from "./team-labels";
import { formatLondon } from "./london-time";
import { selectRegistrationMatch } from "./registration-match-select";
import { lockTeamSlots, type SlotFillTx } from "./team-slot-fill";
import { isBillingPaused } from "./club-billing-rules";
import { organisersAnnounce } from "./list-announcer";
import { loadOrganisersAnnounce } from "./list-announcer-store";
import { t } from "./i18n/t";
import { dayLabel } from "./i18n/dates";
import { earlierSheetLike, recordTeamSheet, type StoredTeamSheet } from "./team-sheet-history";
import {
  bestSwap,
  buildChangeNotice,
  checkSheetFacts,
  sameSheet,
  type SheetSide,
  buildNameProblems,
  buildReminderText,
  buildTeamsText,
  diffSheets,
  isProposalDue,
  isReminderDue,
  effectiveTeamsReadyTime,
  planTeamChange,
  resolveSheetName,
  resolveSwap,
  unevenSides,
  type ChangeItem,
  type NameResolution,
  type SheetPlayer,
  type SheetSlot,
  type SheetTeam,
  type TeamCommand,
} from "./team-proposal-rules";
import { identifyRefs, personPickerFor } from "./pipeline/identify-batch";
import type { PersonPicker, PersonPicks, WhoRosterMember } from "./pipeline/who-is-who";
import { loadClubWhoRoster } from "./club-who-roster";
import { recordMatchTimeQuestion, teamsAskRef } from "./admin-group-log";
import { DEFAULT_SEED_RATING } from "./default-seed";
import { constraintLines, planConstraintChange } from "./team-constraints";
import { perTeamFor, playerRange, teamsNeeded } from "./flex-format-rules";
import { openSquadMinimum } from "./open-squad";
import { justPlayedMatch, playedGameReplacements, teamCommandFixesPlayedGame } from "./played-game-rules";
import type { HqSquadChange } from "./hq-squad-reader-prompt";
import { recordAttendanceEvent, type AttendanceEventSink, type AttendanceStatusLike } from "./attendance-events";
import { adminGroupSourceRef } from "./admin-added";
import { provisionNewPerson } from "./resolve-or-provision-name";

export interface TeamProposalDeps {
  /** The shared generator. Injected in tests only. */
  generate?: (matchId: string, opts: GenerateTeamsOptions) => Promise<GenerateTeamsResult>;
  /** The rating each player is balanced on (`matchRatingsFor`). Injected in tests only. */
  ratings?: (matchId: string, orgId: string, userIds: string[]) => Promise<Map<string, number>>;
  /** Do the organisers announce the teams themselves? */
  announce?: (org: { id: string }) => boolean | Promise<boolean>;
  /** Who the command's names are (`pipeline/who-is-who.ts`). Injected in
   *  tests; absent, `personPickerFor`. */
  identify?: PersonPicker;
  /** Tests: the club as who-is-who is shown it. Absent: loaded. */
  club?: (players: SheetPlayer[]) => Promise<WhoRosterMember[]>;
}

export type TeamReplyOutcome =
  | "teams-shown"
  | "teams-built"
  | "teams-not-built"
  | "teams-no-match"
  | "teams-no-teams"
  | "teams-swapped"
  | "teams-moved"
  | "teams-replaced"
  | "teams-name-unclear"
  | "teams-same-team"
  | "teams-already-there"
  | "teams-uneven"
  | "teams-changed"
  | "teams-unchanged"
  | "teams-suggested"
  | "teams-suggested-final"
  | "teams-suggest-none"
  | "teams-final"
  /** An organiser's tagged whole sheet put in force (T452). */
  | "teams-updated"
  | "teams-not-asked"
  | "teams-restored"
  | "teams-set"
  | "teams-restore-same"
  | "teams-restore-none"
  | "teams-sheet-invalid"
  /** The organisers' own teams, posted untagged in HQ (2026-11-27): set
   *  and final, nothing said. */
  | "teams-posted"
  /** Posted untagged, and exactly the teams as they stand: approved. */
  | "teams-posted-same";

export interface TeamReply {
  outcome: TeamReplyOutcome;
  /** Null only for "teams-not-asked": nothing is said. */
  replyText: string | null;
}

const ACTIVE: Array<"UPCOMING" | "TEAMS_GENERATED" | "TEAMS_PUBLISHED"> = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"];

const gen = (deps: TeamProposalDeps | undefined) =>
  deps?.generate ?? ((id: string, opts: GenerateTeamsOptions) => generateTeamsForMatch(id, opts));
const ratingsOf = (deps: TeamProposalDeps | undefined) => deps?.ratings ?? matchRatingsFor;
const announces = async (deps: TeamProposalDeps | undefined, orgId: string): Promise<boolean> =>
  deps?.announce ? deps.announce({ id: orgId }) : loadOrganisersAnnounce(orgId);

// ── Reading the match and its teams ───────────────────────────────────

interface MatchRow {
  id: string;
  activityId: string;
  date: Date;
  status: string;
  teamLabels?: string[] | null;
  /** The match's own places (a size switch changes them). */
  maxPlayers?: number;
}

async function activeMatches(orgId: string): Promise<MatchRow[]> {
  const activities = await db.activity.findMany({ where: { orgId }, select: { id: true } });
  if (activities.length === 0) return [];
  return (await db.match.findMany({
    where: { activityId: { in: activities.map((a) => a.id) }, status: { in: ACTIVE } },
    orderBy: { date: "asc" },
  })) as unknown as MatchRow[];
}

/**
 * The match the admin group's commands are about: the club's registration
 * match, except that a change to the teams on match day after kickoff is
 * for the game just played (`played-game-rules.ts`, Kemal 2026-11-10).
 */
async function commandMatch(orgId: string, now: Date, command?: TeamCommand): Promise<MatchRow | null> {
  if (command && teamCommandFixesPlayedGame(command)) {
    const played = await playedGame(orgId, now);
    if (played) return played;
  }
  return selectRegistrationMatch(await activeMatches(orgId), now) ?? null;
}

/** How far either side of `now` the games of the London day are read. */
const PLAYED_WINDOW_MS = 36 * 60 * 60 * 1000;

/** The club's game just played today, if a team change is for it
 *  (`justPlayedMatch`); null otherwise. */
async function playedGame(orgId: string, now: Date): Promise<MatchRow | null> {
  const activities = await db.activity.findMany({ where: { orgId }, select: { id: true } });
  if (activities.length === 0) return null;
  const rows = (await db.match.findMany({
    where: {
      activityId: { in: activities.map((a) => a.id) },
      date: { gte: new Date(now.getTime() - PLAYED_WINDOW_MS), lte: new Date(now.getTime() + PLAYED_WINDOW_MS) },
    },
    orderBy: { date: "asc" },
  })) as unknown as MatchRow[];
  const completed = rows.filter((m) => m.status === "COMPLETED").map((m) => m.id);
  const withTeams = new Set(
    completed.length
      ? (await db.teamAssignment.findMany({ where: { matchId: { in: completed } }, select: { matchId: true } })).map((x) => x.matchId)
      : [],
  );
  return justPlayedMatch(rows.map((m) => ({ ...m, hasTeams: withTeams.has(m.id) })), now);
}

/** The game was played (completed): a change fixes it, nothing is posted
 *  in the players' group and nothing asks for YES. */
const isPlayed = (match: MatchRow) => match.status === "COMPLETED";

/** On a played game, the reply says which game it is, and that the
 *  players' group hears nothing. Any other game: the text as it is. */
function playedLead(sheet: Sheet, lang: string | null | undefined, text: string): string {
  return isPlayed(sheet.match) ? `${t(lang).tp_played_game({ kickoff: sheet.kickoff })}\n\n${text}` : text;
}

interface Sheet {
  match: MatchRow;
  orgId: string;
  slots: SheetSlot[];
  players: SheetPlayer[];
  nameOf: Map<string, string>;
  /** Confirmed players with no team. */
  unseatedIds: string[];
  /** Every confirmed player, on the teams or not: who a build can name. */
  squad: SheetPlayer[];
  labels: [string, string];
  kickoff: string;
  venue: string;
  perTeam: number;
  /** The fewest confirmed players the teams are made with. */
  needed: number;
  confirmed: number;
}

async function loadSheet(match: MatchRow, lang: string | null | undefined, extraUserIds: string[] = []): Promise<Sheet> {
  const activity = (await db.activity.findUnique({ where: { id: match.activityId } })) as unknown as {
    orgId: string;
    sportId: string;
    venue: string;
    minPlayers?: number | null;
    maxPlayers?: number | null;
  };
  const [org, sport, rows, attendance] = await Promise.all([
    db.organisation.findUnique({ where: { id: activity.orgId } }),
    db.sport.findUnique({ where: { id: activity.sportId } }),
    db.teamAssignment.findMany({ where: { matchId: match.id }, orderBy: { id: "asc" } }),
    db.attendance.findMany({ where: { matchId: match.id } }),
  ]);
  const confirmedIds = new Set(attendance.filter((a) => a.status === "CONFIRMED").map((a) => a.userId));
  const slots: SheetSlot[] = rows.map((r) => ({
    slotId: r.id,
    userId: r.userId,
    team: r.team as SheetTeam,
    playing: confirmedIds.has(r.userId),
  }));
  const seated = new Set(slots.map((s) => s.userId));
  const unseatedIds = [...confirmedIds].filter((id) => !seated.has(id));
  const ids = [...new Set([...slots.map((s) => s.userId), ...unseatedIds, ...extraUserIds])];
  const [users, aliases] = await Promise.all([
    ids.length ? db.user.findMany({ where: { id: { in: ids } } }) : Promise.resolve([]),
    ids.length ? db.userAlias.findMany({ where: { orgId: activity.orgId, userId: { in: ids } } }) : Promise.resolve([]),
  ]);
  const nameOf = new Map(users.map((u) => [u.id, u.name ?? "?"]));
  const asPlayer = (userId: string): SheetPlayer => ({
    userId,
    name: nameOf.get(userId) ?? "?",
    aliases: aliases.filter((a) => a.userId === userId).map((a) => a.alias),
  });
  const players: SheetPlayer[] = slots.map((s) => asPlayer(s.userId));
  const squad: SheetPlayer[] = [...confirmedIds].map(asPlayer);
  return {
    match,
    orgId: activity.orgId,
    slots,
    players,
    nameOf,
    unseatedIds,
    squad,
    labels: resolveTeamLabels(match, org, sport, lang),
    kickoff: formatLondon(match.date, "HH:mm"),
    venue: activity.venue,
    perTeam: sport?.playersPerTeam ?? 0,
    // The fewest the teams are made with (2026-11-03): the game's minimum
    // inside this match's own places, or two full sides as before. The
    // same rule `generateTeamsForMatch` applies.
    needed: sport
      ? (() => {
          // An open squad (open-squad.ts): its minimum, no format.
          if ((org as { openSquad?: boolean } | null)?.openSquad === true) {
            return openSquadMinimum({ minPlayers: activity.minPlayers ?? null, playersPerTeam: sport.playersPerTeam });
          }
          const range = playerRange({ minPlayers: activity.minPlayers ?? null, maxPlayers: activity.maxPlayers ?? null, playersPerTeam: sport.playersPerTeam });
          const perTeam = perTeamFor({ maxPlayers: match.maxPlayers ?? 0, playersPerTeam: sport.playersPerTeam });
          return teamsNeeded({ places: perTeam * 2, range });
        })()
      : 0,
    confirmed: confirmedIds.size,
  };
}

function teamsText(sheet: Sheet, lang: string | null | undefined, final: boolean, announce: boolean): string {
  const side = (team: SheetTeam) =>
    sheet.slots.filter((s) => s.team === team).map((s) => ({ name: sheet.nameOf.get(s.userId) ?? "?", out: !s.playing }));
  return buildTeamsText({
    lang,
    final,
    announce,
    redLabel: sheet.labels[0],
    yellowLabel: sheet.labels[1],
    red: side("RED"),
    yellow: side("YELLOW"),
    unseated: sheet.unseatedIds.map((id) => sheet.nameOf.get(id) ?? "?"),
    kickoff: sheet.kickoff,
    venue: sheet.venue,
  });
}

/** Too few confirmed to balance: the game's minimum, else two full sides. */
const neededFor = (sheet: Sheet) => sheet.needed;
const isShort = (sheet: Sheet) => sheet.confirmed < neededFor(sheet);

function shortSquadText(sheet: Sheet, lang: string | null | undefined): string {
  return t(lang).tp_short_squad({ kickoff: sheet.kickoff, confirmed: sheet.confirmed, needed: neededFor(sheet) });
}

/** Players still playing on each side of the sheet. */
function sideCounts(sheet: Sheet): { red: number; yellow: number } {
  const n = (team: SheetTeam) => sheet.slots.filter((x) => x.team === team && x.playing).length;
  return { red: n("RED"), yellow: n("YELLOW") };
}

// ── The proposal row ──────────────────────────────────────────────────

/**
 * The states in which the teams are the question waiting for YES:
 * "proposed", and "uneven-asked" (the sides were uneven and the first YES
 * was answered with a warning; the next YES makes them final). Any change
 * reposts them and goes back to "proposed".
 */
const WAITING = ["proposed", "uneven-asked"];

interface ProposalRow {
  id: string;
  orgId: string;
  matchId: string;
  state: string;
  askedAt: Date;
  approvedAt: Date | null;
  toldSheet: unknown;
  remindedAt: Date | null;
  updatedAt: Date;
}

/**
 * The teams are now the question in the admin group: the proposal is
 * (re)opened, and a pasted list still waiting for YES is superseded. True
 * when a live list was superseded, so the reply can say so.
 */
async function askAboutTeams(orgId: string, matchId: string, now: Date): Promise<boolean> {
  const liveLists = await db.adminSquadProposal.count({ where: { orgId, resolvedAt: null, expiresAt: { gte: now } } });
  await db.adminSquadProposal.updateMany({ where: { orgId, resolvedAt: null }, data: { resolvedAt: now, outcome: "superseded" } });
  await db.adminTeamProposal.upsert({
    where: { matchId },
    create: { orgId, matchId, state: "proposed", askedAt: now },
    update: { state: "proposed", askedAt: now, approvedAt: null, approvedByUserId: null },
  });
  return liveLists > 0;
}

/** The proposal text, with the "list not applied" line when one was
 *  superseded. Recorded as MatchTime's question about these teams, so a
 *  YES that follows it (or quotes it) is known to be about them
 *  (`admin-group-confirm-rules.ts`). */
async function propose(sheet: Sheet, lang: string | null | undefined, now: Date, announce: boolean): Promise<string> {
  const superseded = await askAboutTeams(sheet.orgId, sheet.match.id, now);
  const text = teamsText(sheet, lang, false, announce);
  const out = superseded ? `${t(lang).tp_list_superseded}\n\n${text}` : text;
  await recordMatchTimeQuestion({ orgId: sheet.orgId, askRef: teamsAskRef(sheet.match.id), text: out, now });
  await keepSheet(sheet, text, now);
  return out;
}

/** The players on each side now, those still playing. */
const sidesOf = (sheet: Sheet): SheetSide[] => sheet.slots.filter((x) => x.playing).map((x) => ({ userId: x.userId, team: x.team }));

/** The sheet about to be posted, kept so a reply to it can bring it back. */
async function keepSheet(sheet: Sheet, text: string, now: Date): Promise<void> {
  if (sheet.slots.length === 0) return;
  await recordTeamSheet({ orgId: sheet.orgId, matchId: sheet.match.id, slots: sidesOf(sheet), text, now });
}

/** The final teams as a post, kept like a proposal. */
async function finalText(sheet: Sheet, lang: string | null | undefined, now: Date, announce: boolean): Promise<string> {
  const text = teamsText(sheet, lang, true, announce);
  await keepSheet(sheet, text, now);
  return text;
}

/**
 * A pasted squad list was just asked about in the admin group: the teams
 * waiting for YES (if any) are set aside, so the next YES applies the
 * list. Returns how many were set aside (0 or 1).
 */
export async function setAsideTeamProposal(orgId: string): Promise<number> {
  const res = await db.adminTeamProposal.updateMany({ where: { orgId, state: { in: WAITING } }, data: { state: "set-aside" } });
  return res.count;
}

// ── The commands ──────────────────────────────────────────────────────

/** "me" is the sender; anyone else is the model's pick for the name
 *  (`people`, who-is-who over the message, 2026-11-09). */
function resolveName(
  raw: string,
  players: SheetPlayer[],
  senderUserId: string,
  people: PersonPicks | undefined,
  clubNameOf: ReadonlyMap<string, string> = new Map(),
): NameResolution {
  if (raw.trim().toLowerCase() === "me") {
    return players.some((p) => p.userId === senderUserId) ? { kind: "one", userId: senderUserId } : { kind: "unknown" };
  }
  return resolveSheetName(raw, players, people, clubNameOf);
}

/** Every name a command quotes, for one who-is-who call. */
function commandNames(command: TeamCommand): string[] {
  switch (command.kind) {
    case "reshuffle":
      return [...command.sides.map((x) => x.name), ...command.together.flat(), ...(command.apart ?? []).flat()];
    case "change":
      return [...command.moves, ...command.sides.map((x) => x.name), ...command.together.flat(), ...(command.apart ?? []).flat()];
    case "set":
      return [...command.red, ...command.yellow];
    default:
      return [];
  }
}

/**
 * Every name of one change, resolved before anything is written. Any name
 * that does not land on one player fails the whole change (2026-10-29).
 */
function resolveAll(
  raws: string[],
  players: SheetPlayer[],
  senderUserId: string,
  people: PersonPicks | undefined,
  clubNameOf: ReadonlyMap<string, string> = new Map(),
): { ok: true; ids: string[] } | { ok: false; problems: Array<{ raw: string; res: NameResolution }> } {
  const ids: string[] = [];
  const problems: Array<{ raw: string; res: NameResolution }> = [];
  for (const raw of raws) {
    const res = resolveName(raw, players, senderUserId, people, clubNameOf);
    if (res.kind === "one") ids.push(res.userId);
    else if (!problems.some((p) => p.raw === raw)) problems.push({ raw, res });
  }
  return problems.length ? { ok: false, problems } : { ok: true, ids };
}

/**
 * The generator's pins for new teams: each person put on a side. First
 * instruction about a person wins. People put together are NOT pinned
 * (review of #619): they go to the balancer as a group, as in the players'
 * group, so no colour is invented for them.
 */
function pinsFor(sides: Array<{ ids: string[]; to: SheetTeam }>): Record<string, SheetTeam> {
  const pins: Record<string, SheetTeam> = {};
  for (const s of sides) for (const id of s.ids) pins[id] ??= s.to;
  return pins;
}

type NamedGroups = Array<Array<{ userId: string; name: string }>>;

/**
 * One team change asked for in the admin group by a proven owner or
 * admin, as the shared pipeline read it (the router's `balancer` route,
 * then the teams extractor: `admin-group-understand.ts`).
 */
export async function handleTeamCommand(args: {
  orgId: string;
  lang: string | null | undefined;
  command: TeamCommand;
  senderUserId: string;
  messageId: string;
  now: Date;
  /** Asked of MatchTime by fact: the Pi's mention flag, or a reply to
   *  MatchTime's own message. A build needs it (Kemal, 2026-10-30). */
  addressed: boolean;
  /** For "restore": the stored sheet the message replies to, if any. */
  quotedSheet?: StoredTeamSheet | null;
  /** The message, for who-is-who to read its names in (2026-11-09). */
  body?: string;
  senderName?: string | null;
  /** The organisers' own teams posted untagged in HQ (2026-11-27,
   *  `setPostedTeams`): a "set" only; it replaces the teams in force,
   *  nothing said. */
  posted?: boolean;
  deps?: TeamProposalDeps;
}): Promise<TeamReply> {
  const { orgId, lang, now, deps, command } = args;
  if (args.posted && command.kind !== "set") return { outcome: "teams-not-asked", replyText: null };
  const s = t(lang);
  const announce = await announces(deps, orgId);

  const match = await commandMatch(orgId, now, command);
  if (!match) return { outcome: "teams-no-match", replyText: s.tp_no_match };

  /** `groups`: people the new teams must keep together or split
   *  (2026-11-16); each group is said met or not above the proposal, from
   *  what the balancer made. */
  const build = async (
    pins: Record<string, SheetTeam> = {},
    groups: { together: NamedGroups; apart: NamedGroups } = { together: [], apart: [] },
  ): Promise<TeamReply> => {
    const { together, apart } = groups;
    if (!args.addressed) {
      // Untagged, and not a reply to MatchTime: the organisers' own talk
      // about the teams. Nothing built, nothing said.
      console.log(`[team-proposal] ${args.messageId}: would build teams on match ${match.id}, not asked of MatchTime: nothing done`);
      return { outcome: "teams-not-asked", replyText: null };
    }
    const res = await gen(deps)(match.id, {
      ...(Object.keys(pins).length ? { pinnedToTeam: pins } : {}),
      ...(together.length ? { together: together.map((g) => g.map((m) => m.userId)) } : {}),
      ...(apart.length ? { apart: apart.map((g) => g.map((m) => m.userId)) } : {}),
    });
    if (!res.ok) {
      console.log(`[team-proposal] ${args.messageId}: teams not built on match ${match.id}`);
      // A whole sentence, never the generator's bare fragment: the count
      // and what to do when the squad is short, else the reason wrapped
      // as the players' group gets it (`balancer_refusal`).
      const now = await loadSheet(match, lang);
      const replyText = isShort(now) ? shortSquadText(now, lang) : s.balancer_refusal({ reason: res.reason });
      return { outcome: "teams-not-built", replyText };
    }
    const fresh = (await db.match.findUnique({ where: { id: match.id } })) as unknown as MatchRow;
    const sheet = await loadSheet(fresh ?? match, lang);
    console.log(
      `[team-proposal] ${args.messageId}: teams built on match ${match.id}, ${sheet.slots.length} on the teams, ${Object.keys(pins).length} pinned`,
    );
    const proposal = await propose(sheet, lang, now, announce);
    const lines = constraintLines({ together, apart, unmet: res.unmet ?? { together: [], apart: [] }, lang });
    return { outcome: "teams-built", replyText: lines.length ? `${lines.join("\n")}\n\n${proposal}` : proposal };
  };

  const sheet = await loadSheet(match, lang);
  // Who every name in the command is: the model's pick from the players on
  // the teams and in the squad, with the message (`who-is-who.ts`), one
  // call. No name is matched by spelling.
  // The WHOLE club is shown, the players on the teams and in the squad
  // marked, so a namesake not playing makes a name ambiguous (review of
  // #574). No call for a command that names nobody.
  const candidates = [...new Map([...sheet.players, ...sheet.squad].map((p) => [p.userId, p])).values()];
  const names = commandNames(command);
  // A whole sheet ("set"), posted untagged (2026-11-27) or pasted with a
  // tag (FNF HQ, 4 Dec), is about the players in THIS game: who-is-who is
  // shown the confirmed players only, so a member not playing never takes
  // a name from one who is (FNF: plain "Umar" off the game, "Umar Noor"
  // playing, the sheet's "Umar"). Two confirmed players a name could be
  // stay ambiguous. Every other command keeps the whole club (review of
  // #574, #632).
  const club =
    names.length === 0
      ? []
      : command.kind === "set"
        ? sheet.squad.map((p) => ({ userId: p.userId, name: p.name, aliases: p.aliases, note: "playing this game" }))
        : deps?.club
          ? await deps.club(candidates)
          : await loadClubWhoRoster(orgId, candidates, "on the teams or in the squad");
  const clubNameOf = new Map(club.map((m) => [m.userId, m.name || (m.aliases ?? [])[0] || "?"]));
  const { people } = await identifyRefs({
    picker: deps?.identify ?? personPickerFor(),
    refs: names,
    body: args.body ?? names.join(", "),
    author: args.senderName ?? null,
    senderUserId: args.senderUserId,
    roster: club,
    where: "HQ, the club organisers' admin group, about the teams",
  });
  const final = match.status === "TEAMS_PUBLISHED" || isPlayed(match);
  const label = (team: SheetTeam) => (team === "RED" ? sheet.labels[0] : sheet.labels[1]);
  const nameOf = (id: string) => sheet.nameOf.get(id) ?? "?";
  const unclear = (problems: Array<{ raw: string; res: NameResolution }>): TeamReply => ({
    outcome: "teams-name-unclear",
    replyText: buildNameProblems(lang, problems),
  });

  /** New teams, keeping who was put on a side or together. Named against the whole squad. */
  const buildWith = async (sides: Array<{ name: string; to: SheetTeam }>, together: string[][], apart: string[][] = []): Promise<TeamReply> => {
    const res = resolveAll([...sides.map((x) => x.name), ...together.flat(), ...apart.flat()], sheet.squad, args.senderUserId, people, clubNameOf);
    if (!res.ok) return unclear(res.problems);
    const one = (raw: string) => (resolveName(raw, sheet.squad, args.senderUserId, people) as { userId: string }).userId;
    const squadName = new Map(sheet.squad.map((p) => [p.userId, p.name]));
    const named = (gs: string[][]): NamedGroups =>
      gs
        .map((g) => [...new Set(g.map(one))].map((userId) => ({ userId, name: squadName.get(userId) ?? nameOf(userId) })))
        .filter((g) => g.length >= 2);
    return build(pinsFor(sides.map((x) => ({ ids: [one(x.name)], to: x.to }))), { together: named(together), apart: named(apart) });
  };

  if (command.kind === "reshuffle") return buildWith(command.sides, command.together, command.apart);

  if (command.kind === "show") {
    if (sheet.slots.length === 0) return build();
    if (final) return { outcome: "teams-shown", replyText: playedLead(sheet, lang, await finalText(sheet, lang, now, announce)) };
    return { outcome: "teams-shown", replyText: await propose(sheet, lang, now, announce) };
  }

  if (command.kind === "restore" || command.kind === "set") {
    return setWholeSheet({ ...args, command, match, sheet, announce, people, clubNameOf, posted: args.posted === true });
  }

  // No teams yet: a pair or a side is a build that keeps them; a move is not.
  if (sheet.slots.length === 0) {
    if (command.kind === "change" && !command.swapSides && command.moves.length === 0) {
      return buildWith(command.sides, command.together, command.apart);
    }
    return { outcome: "teams-no-teams", replyText: s.tp_no_teams };
  }

  const rating = async () => {
    const ids = sheet.slots.map((x) => x.userId);
    const map = await ratingsOf(deps)(match.id, sheet.orgId, ids).catch(() => new Map<string, number>());
    return (id: string) => map.get(id) ?? DEFAULT_SEED_RATING;
  };

  let plan: { team: Map<string, SheetTeam>; moved: string[]; evenedBy: string[] };
  let outcome: TeamReplyOutcome = "teams-changed";
  let lead: string | null = null;

  if (command.kind === "suggest") {
    const pick = bestSwap(sheet.slots, await rating());
    if (!pick) return { outcome: "teams-suggest-none", replyText: s.tp_suggest_none };
    const words = { a: nameOf(pick.red), b: nameOf(pick.yellow) };
    console.log(`[team-proposal] ${args.messageId}: suggested a swap on match ${match.id}${final ? " (final, not made)" : ""}`);
    // Final teams stay as they are: the swap is said, not made.
    if (final) return { outcome: "teams-suggested-final", replyText: s.tp_suggested_final(words) };
    plan = planTeamChange({ slots: sheet.slots, moveIds: [pick.red, pick.yellow], rating: () => 5 });
    outcome = "teams-suggested";
    lead = s.tp_suggested(words);
  } else {
    const { moves, sides, together, swapSides } = command;
    const apart = command.apart ?? [];
    const simple = !swapSides && sides.length === 0 && together.length === 0 && apart.length === 0;
    // "swap A and B": the two must be two players, on different teams.
    if (simple && moves.length === 2) {
      const res = resolveSwap([[moves[0], moves[1]]], sheet.players, people, clubNameOf);
      if (res.kind === "problem") return unclear(res.problems);
      const [a, b] = [res.a, res.b].map((id) => sheet.slots.find((x) => x.userId === id)!);
      if (a.team === b.team) {
        return { outcome: "teams-same-team", replyText: s.tp_same_team({ a: nameOf(a.userId), b: nameOf(b.userId) }) };
      }
      outcome = "teams-swapped";
    }
    const res = resolveAll([...moves, ...sides.map((x) => x.name), ...together.flat(), ...apart.flat()], sheet.players, args.senderUserId, people, clubNameOf);
    if (!res.ok) return unclear(res.problems);
    const one = (raw: string) => (resolveName(raw, sheet.players, args.senderUserId, people) as { userId: string }).userId;
    const sideIds = sides.map((x) => ({ userId: one(x.name), to: x.to }));
    // "put Ali in Red" when he is: one line, as before.
    if (!swapSides && moves.length === 0 && together.length === 0 && apart.length === 0 && sideIds.length === 1) {
      const slot = sheet.slots.find((x) => x.userId === sideIds[0].userId)!;
      if (slot.team === sideIds[0].to) {
        return { outcome: "teams-already-there", replyText: s.tp_already_on({ name: nameOf(slot.userId), team: label(slot.team) }) };
      }
    }
    if (simple && moves.length === 1) outcome = "teams-moved";
    // Every player of one team named, and nobody else ("swap everyone on
    // bibs to non bibs. Switch all 9", read as nine names): moving them
    // all would leave that team empty, so the two teams swap over. Three
    // or more names only; two is "swap A and B", answered above.
    const moveIds = [...new Set(moves.map(one))];
    const playingOn = (team: SheetTeam) => sheet.slots.filter((x) => x.team === team && x.playing).map((x) => x.userId);
    const wholeSide =
      simple &&
      moveIds.length >= 3 &&
      (["RED", "YELLOW"] as const).some((team) => {
        const side = playingOn(team);
        return side.length === moveIds.length && side.every((id) => moveIds.includes(id));
      });
    if (wholeSide) console.log(`[team-proposal] ${args.messageId}: every player of one team named: the teams swap over`);
    plan = planTeamChange({
      slots: sheet.slots,
      swapSides: swapSides || wholeSide,
      moveIds: wholeSide ? [] : moveIds,
      sides: sideIds,
      together: together.map((g) => g.map(one)),
      rating: sideIds.length || together.length ? await rating() : () => 5,
    });
    if (plan.evenedBy.length) {
      const to = plan.team.get(plan.evenedBy[0])!;
      lead = s.tp_evened({ names: plan.evenedBy.map(nameOf).join(", "), team: label(to) });
    }
    // People kept apart (2026-11-16): on the teams as the change above left
    // them, the fewest further swaps that split them while keeping every
    // group put together, and each group said met or not.
    if (apart.length > 0) {
      const togetherIds = together.map((g) => [...new Set(g.map(one))]);
      const apartIds = apart.map((g) => [...new Set(g.map(one))]);
      const keep = planConstraintChange({
        slots: sheet.slots.map((x) => ({ userId: x.userId, team: plan.team.get(x.userId) ?? x.team, playing: x.playing })),
        together: togetherIds,
        apart: apartIds,
        rating: await rating(),
        // Whoever this same message put on a side or moved stays where it
        // put them (review of #619): the apart step never undoes them.
        fixed: [...sideIds.map((x) => x.userId), ...(wholeSide ? [] : moveIds)],
      });
      plan = { ...plan, team: keep.team };
      const named = (gs: string[][]) => gs.filter((g) => g.length >= 2).map((g) => g.map((userId) => ({ userId, name: nameOf(userId) })));
      const lines = constraintLines({ together: named(togetherIds), apart: named(apartIds), unmet: keep.unmet, lang });
      lead = [lead, ...lines].filter(Boolean).join("\n");
      const changedNow = sheet.slots.some((x) => keep.team.get(x.userId) !== x.team);
      // Nothing moved: the lines are the whole answer (met, or why not).
      if (!changedNow) return { outcome: "teams-unchanged", replyText: lines.join("\n") || s.tp_nothing_to_change };
    }
  }

  const changed = sheet.slots.filter((x) => plan.team.get(x.userId) !== x.team);
  if (changed.length === 0) return { outcome: "teams-unchanged", replyText: s.tp_nothing_to_change };

  // Under the per-match slot lock, as every other seat change: a bench
  // claim landing at the same instant cannot interleave with this.
  await db.$transaction(async (tx) => {
    await lockTeamSlots(tx as unknown as SlotFillTx, match.id);
    for (const slot of changed) {
      await tx.teamAssignment.update({ where: { id: slot.slotId }, data: { team: plan.team.get(slot.userId)! } });
    }
  });

  const after = await loadSheet(match, lang);
  console.log(`[team-proposal] ${args.messageId}: ${outcome} on match ${match.id}, ${changed.length} changed side`);
  const withLead = (text: string) => (lead ? `${lead}\n\n${text}` : text);
  if (final) {
    // Final teams stay final; the admin group has now seen this sheet.
    // A played game's too: it is never told again (`teamProposalJobs`
    // reads only a game still to kick off).
    const row = (await db.adminTeamProposal.findUnique({ where: { matchId: match.id } })) as ProposalRow | null;
    if (row?.state === "approved") {
      await db.adminTeamProposal.update({ where: { id: row.id }, data: { toldSheet: after.slots as unknown as object } });
    }
    return { outcome, replyText: playedLead(after, lang, withLead(await finalText(after, lang, now, announce))) };
  }
  return { outcome, replyText: withLead(await propose(after, lang, now, announce)) };
}

/** The attendance writes a line-up fix makes, as one change of the row. */
type Status = NonNullable<AttendanceStatusLike>;
type FixTx = AttendanceEventSink & {
  attendance: {
    findFirst: (a: { where: { matchId: string; userId: string } }) => Promise<{ id: string; status: Status; position: number } | null>;
    update: (a: { where: { id: string }; data: { status: Status } }) => Promise<{ status: Status; position: number }>;
    create: (a: { data: { matchId: string; userId: string; status: Status } }) => Promise<{ status: Status; position: number }>;
  };
  teamAssignment: {
    findFirst: (a: { where: { matchId: string; userId: string } }) => Promise<{ id: string } | null>;
    update: (a: { where: { id: string }; data: { userId: string } }) => Promise<unknown>;
  };
};

/**
 * A REPLACEMENT ON THE GAME JUST PLAYED (Kemal, 2026-11-10: "put Luca in for
 * CJ on bibs" after the game). The HQ squad reader read the message as a
 * change; when every arrival in it takes the place of a player on the
 * teams of the game just played (`justPlayedMatch`, `playedGameReplacements`),
 * this fixes that game's line-up and returns the HQ reply. Null when it is
 * not such a fix: the squad change goes on to the next game, as before.
 *
 * It writes what the match page's own "bring up and put on a team" writes
 * (`src/app/actions/teams.ts` promoteFromBench): the arrival CONFIRMED, so
 * the ratings and Man of the Match count him, and the slot handed over in
 * place (the replacement stands where the replaced player stood). The
 * replaced player, if still CONFIRMED, is DROPPED: he did not play. Each
 * attendance change is logged as an admin's squad edit from the admin
 * group. No other flow runs (no bench offer, no squad or team post in the
 * players' group, no late-drop notice), and no payment field is written.
 */
export async function replaceOnPlayedGame(args: {
  orgId: string;
  lang: string | null | undefined;
  messageId: string;
  senderUserId: string;
  now: Date;
  /** The HQ squad reader's change, its names placed by who-is-who. */
  changes: readonly HqSquadChange[];
  /** The sender is an owner or admin. Changing the teams is theirs; anybody
   *  else asking for a fix gets "organisers-only" and nothing is written. */
  organiser: boolean;
  deps?: Pick<TeamProposalDeps, "announce">;
}): Promise<TeamReply | "organisers-only" | null> {
  const { orgId, lang, now } = args;
  const s = t(lang);
  const match = await playedGame(orgId, now);
  if (!match) return null;
  const sheet = await loadSheet(match, lang);
  const read = playedGameReplacements(args.changes, new Set(sheet.slots.map((x) => x.userId)));
  if (read.kind === "none") return null;
  if (!args.organiser) return "organisers-only";
  if (read.kind === "unclear") {
    return { outcome: "teams-name-unclear", replyText: buildNameProblems(lang, read.names.map((raw) => ({ raw, res: { kind: "unsure" as const } }))) };
  }
  const label = (team: SheetTeam) => (team === "RED" ? sheet.labels[0] : sheet.labels[1]);
  /** An arrival already on the teams: one line, nothing written. */
  const alreadyOn = (userId: string, name: string): TeamReply | null => {
    const on = sheet.slots.find((x) => x.userId === userId);
    return on ? { outcome: "teams-already-there", replyText: s.tp_already_on({ name: sheet.nameOf.get(userId) ?? name, team: label(on.team) }) } : null;
  };
  // Every known arrival is checked before anybody new is added.
  for (const f of read.fixes) {
    const on = f.inUserId ? alreadyOn(f.inUserId, f.inName) : null;
    if (on) return on;
  }
  // Somebody nobody in the club is: added as an organiser's add in HQ is.
  const fixes: Array<{ inUserId: string; outUserId: string }> = [];
  for (const f of read.fixes) {
    const inUserId = f.inUserId ?? (await provisionNewPerson(orgId, f.inName, { adminConfirmed: true }))?.userId ?? null;
    if (!inUserId) return { outcome: "teams-name-unclear", replyText: buildNameProblems(lang, [{ raw: f.inName, res: { kind: "unsure" } }]) };
    const on = alreadyOn(inUserId, f.inName);
    if (on) return on;
    fixes.push({ inUserId, outUserId: f.outUserId });
  }

  const event = { cause: "admin-squad-edit" as const, actorKind: "admin" as const, actorUserId: args.senderUserId, sourceRef: adminGroupSourceRef(args.messageId) };
  const setStatus = async (tx: FixTx, userId: string, to: "CONFIRMED" | "DROPPED") => {
    const prior = await tx.attendance.findFirst({ where: { matchId: match.id, userId } });
    if (prior?.status === to || (to === "DROPPED" && prior?.status !== "CONFIRMED")) return;
    const row = prior
      ? await tx.attendance.update({ where: { id: prior.id }, data: { status: to } })
      : await tx.attendance.create({ data: { matchId: match.id, userId, status: to } });
    await recordAttendanceEvent(
      tx,
      { matchId: match.id, userId, orgId, fromStatus: prior?.status ?? null, toStatus: row.status, fromPosition: prior?.position ?? null, toPosition: row.position ?? null },
      { ...event, note: to === "CONFIRMED" ? "put in on the game just played, from the admin group" : "replaced on the game just played, from the admin group" },
    );
  };
  // Under the per-match slot lock, as every other seat change.
  const done: typeof fixes = [];
  await db.$transaction(async (raw) => {
    const tx = raw as unknown as FixTx & SlotFillTx;
    await lockTeamSlots(tx, match.id);
    for (const f of fixes) {
      const slot = await tx.teamAssignment.findFirst({ where: { matchId: match.id, userId: f.outUserId } });
      if (!slot) continue;
      await setStatus(tx, f.inUserId, "CONFIRMED");
      await setStatus(tx, f.outUserId, "DROPPED");
      await tx.teamAssignment.update({ where: { id: slot.id }, data: { userId: f.inUserId } });
      done.push(f);
    }
  });

  const after = await loadSheet(match, lang, done.map((f) => f.outUserId));
  const teamOf = (userId: string) => after.slots.find((x) => x.userId === userId)?.team ?? "RED";
  const lines = done.map((f) => s.tp_change_replaced({ to: after.nameOf.get(f.inUserId) ?? "?", from: after.nameOf.get(f.outUserId) ?? "?", team: label(teamOf(f.inUserId)) }));
  console.log(`[team-proposal] ${args.messageId}: ${done.length} replacement(s) on played match ${match.id}`);
  if (done.length === 0) return { outcome: "teams-unchanged", replyText: s.tp_nothing_to_change };
  const announce = await announces(args.deps, orgId);
  return { outcome: "teams-replaced", replyText: playedLead(after, lang, `${lines.join("\n")}\n\n${await finalText(after, lang, now, announce)}`) };
}

/**
 * An admin's YES, when the teams are the question waiting. Null when they
 * are not (the caller then tries a pasted list's YES).
 */
export async function answerTeamsYes(args: {
  orgId: string;
  lang: string | null | undefined;
  senderUserId: string;
  messageId: string;
  now: Date;
  deps?: TeamProposalDeps;
}): Promise<TeamReply | null> {
  const { orgId, lang, now, deps } = args;
  const s = t(lang);
  const row = (await db.adminTeamProposal.findFirst({
    where: { orgId, state: { in: WAITING } },
    orderBy: { askedAt: "desc" },
  })) as ProposalRow | null;
  if (!row) return null;
  const match = (await db.match.findUnique({ where: { id: row.matchId } })) as unknown as MatchRow | null;
  if (!match || !(ACTIVE as string[]).includes(match.status) || match.date.getTime() < now.getTime() - 6 * 60 * 60 * 1000) {
    // A question about a game that is over: it no longer waits.
    await db.adminTeamProposal.updateMany({ where: { id: row.id, state: row.state }, data: { state: "set-aside" } });
    return null;
  }
  const sheet = await loadSheet(match, lang);
  if (sheet.slots.length === 0) {
    await db.adminTeamProposal.updateMany({ where: { id: row.id, state: row.state }, data: { state: "set-aside" } });
    return { outcome: "teams-no-teams", replyText: s.tp_no_teams };
  }
  // UNEVEN SIDES ASK TWICE (2026-10-14). The first YES on uneven sides is
  // answered with the counts and leaves them unapproved; the next YES,
  // with nothing changed in between, makes them final as they are. A
  // change reposts the teams and puts the question back to "proposed".
  const { red, yellow } = sideCounts(sheet);
  if (row.state === "proposed" && unevenSides(red, yellow)) {
    const asked = await db.adminTeamProposal.updateMany({ where: { id: row.id, state: "proposed" }, data: { state: "uneven-asked" } });
    if (asked.count === 0) return null;
    console.log(`[team-proposal] ${args.messageId}: uneven sides on match ${match.id}, asked again`);
    const replyText = s.tp_uneven_confirm({ redLabel: sheet.labels[0], red, yellowLabel: sheet.labels[1], yellow });
    await recordMatchTimeQuestion({ orgId, askRef: teamsAskRef(match.id), text: replyText, now });
    return { outcome: "teams-uneven", replyText };
  }
  // Claimed once: two admins' YES approve once.
  const claimed = await db.adminTeamProposal.updateMany({
    where: { id: row.id, state: row.state },
    data: { state: "approved", approvedAt: now, approvedByUserId: args.senderUserId, toldSheet: sheet.slots as unknown as object },
  });
  if (claimed.count === 0) return null;
  await db.match.update({ where: { id: match.id }, data: { status: "TEAMS_PUBLISHED" } });
  // No team sheet picture here (Kemal, 2026-10-30): it is drawn only when
  // an organiser asks for it, tagged (`admin-group-graphics.ts`).

  if (await announces(deps, orgId)) {
    console.log(`[team-proposal] ${args.messageId}: teams final on match ${match.id}, organisers announce`);
    return { outcome: "teams-final", replyText: s.tp_final_reply_quiet };
  }
  const side = (team: SheetTeam) =>
    sheet.slots.filter((x) => x.team === team && x.playing).map((x) => ({ name: sheet.nameOf.get(x.userId) ?? "?" }));
  await db.botJob.create({
    data: {
      orgId,
      kind: "group",
      // The match, so a reply quoting the teams post resolves to it.
      matchId: match.id,
      text: formatTeamsPost({
        redLabel: sheet.labels[0],
        yellowLabel: sheet.labels[1],
        red: side("RED"),
        yellow: side("YELLOW"),
        kickoff: sheet.kickoff,
        venue: sheet.venue,
        lang,
      }),
    },
  });
  console.log(`[team-proposal] ${args.messageId}: teams final on match ${match.id}, posted to the players' group`);
  return { outcome: "teams-final", replyText: s.tp_final_reply_posted };
}

// ── The due-posts poll ────────────────────────────────────────────────

export interface TeamProposalOrg {
  id: string;
  language: string | null;
  adminGroupId: string | null;
  squadMode?: string | null;
  teamsReadyTime?: string | null;
  listAnnouncer?: string | null;
  billingStatus?: string | null;
  whatsappBotEnabled?: boolean | null;
}

/** Today's (London) game still to kick off, the soonest. */
async function matchDayMatch(orgId: string, now: Date): Promise<MatchRow | null> {
  const today = formatLondon(now, "yyyy-MM-dd");
  return (
    (await activeMatches(orgId)).find(
      (m) => m.date.getTime() > now.getTime() && formatLondon(m.date, "yyyy-MM-dd") === today,
    ) ?? null
  );
}

async function queueAdminGroup(orgId: string, text: string, matchId?: string): Promise<void> {
  // The admin channel decides at emit time: the admin group when the Pi
  // can post there (09:00 to 22:59 London), else the owner by DM. Its
  // match, so an HQ reply quoting it resolves to it (slice S4 review).
  await db.botJob.create({ data: { orgId, kind: "admin-group", text, ...(matchId ? { matchId } : {}) } });
}

/**
 * Called on every due-posts poll for a live club (`bot-scheduler.ts`).
 * Queues, as `admin-group` BotJobs, at most one of: the "Teams ready"
 * proposal, the kickoff-minus-2-hours reminder, a change notice after
 * approval. Returns how many it queued. Never posts in the players' group.
 */
export async function teamProposalJobs(args: { org: TeamProposalOrg; now: Date; deps?: TeamProposalDeps }): Promise<number> {
  const { org, now, deps } = args;
  if (!org.adminGroupId || org.squadMode === "monthly" || org.whatsappBotEnabled === false || isBillingPaused(org)) return 0;
  const match = await matchDayMatch(org.id, now);
  if (!match) return 0;
  const lang = org.language;
  const announce = deps?.announce ? await deps.announce({ id: org.id }) : organisersAnnounce(org);
  const row = (await db.adminTeamProposal.findUnique({ where: { matchId: match.id } })) as ProposalRow | null;

  // 1. "Teams ready".
  if (!row) {
    if (match.status === "TEAMS_PUBLISHED") return 0;
    if (!isProposalDue({ now, kickoff: match.date, readyTime: effectiveTeamsReadyTime(org.teamsReadyTime, organisersAnnounce(org)) })) return 0;
    const sheet = await loadSheet(match, lang);
    // The balancer's own minimum: two full sides (`generateTeamsForMatch`).
    // Short at the ready time: the admin group is told once per match (the
    // count, and what to do), and the proposal still follows on its own
    // if the squad fills before kickoff. Never repeated on every poll.
    if (sheet.slots.length === 0 && isShort(sheet)) {
      try {
        await db.sentNotification.create({ data: { key: `team-proposal:short:${match.id}`, kind: "admin-notice", matchId: match.id } });
      } catch {
        return 0;
      }
      await queueAdminGroup(org.id, shortSquadText(sheet, lang), match.id);
      console.log(`[team-proposal] org ${org.id}: squad short for teams on match ${match.id} (${sheet.confirmed} of ${neededFor(sheet)})`);
      return 1;
    }
    const key = `team-proposal:auto:${match.id}`;
    try {
      await db.sentNotification.create({ data: { key, kind: "admin-notice", matchId: match.id } });
    } catch {
      return 0;
    }
    let ready = sheet;
    if (sheet.slots.length === 0) {
      const res = await gen(deps)(match.id, {});
      if (!res.ok) {
        // Not this time; the next poll tries again.
        await db.sentNotification.deleteMany({ where: { key } });
        console.log(`[team-proposal] org ${org.id}: teams not built on match ${match.id}`);
        return 0;
      }
      ready = await loadSheet(match, lang);
    }
    await queueAdminGroup(org.id, await propose(ready, lang, now, announce), match.id);
    console.log(`[team-proposal] org ${org.id}: proposed teams on match ${match.id} (${ready.slots.length} on the teams)`);
    return 1;
  }

  // 2. Nobody approved by kickoff minus 2 hours: one reminder.
  if (row.state !== "approved" && match.status !== "TEAMS_PUBLISHED") {
    if (row.remindedAt || !isReminderDue({ now, kickoff: match.date })) return 0;
    const claimed = await db.adminTeamProposal.updateMany({ where: { id: row.id, remindedAt: null }, data: { remindedAt: now } });
    if (claimed.count === 0) return 0;
    const reminder = buildReminderText(lang, match.date);
    await queueAdminGroup(org.id, reminder, match.id);
    await recordMatchTimeQuestion({ orgId: org.id, askRef: teamsAskRef(match.id), text: reminder, now });
    console.log(`[team-proposal] org ${org.id}: reminder on match ${match.id}`);
    return 1;
  }

  // 3. After approval: tell the admin group what changed in the teams.
  if (row.state !== "approved" || match.status !== "TEAMS_PUBLISHED" || !Array.isArray(row.toldSheet)) return 0;
  const told = row.toldSheet as SheetSlot[];
  const sheet = await loadSheet(match, lang, told.map((x) => x.userId));
  const changes = diffSheets(told, sheet.slots);
  if (changes.length === 0) return 0;
  const claimed = await db.adminTeamProposal.updateMany({
    where: { id: row.id, updatedAt: row.updatedAt },
    data: { toldSheet: sheet.slots as unknown as object },
  });
  if (claimed.count === 0) return 0;
  const name = (id: string) => sheet.nameOf.get(id) ?? "?";
  const label = (team: SheetTeam) => (team === "RED" ? sheet.labels[0] : sheet.labels[1]);
  const items: ChangeItem[] = changes.map((c) =>
    c.kind === "replaced"
      ? { kind: "replaced", team: label(c.team), from: name(c.fromUserId), to: name(c.toUserId) }
      : { kind: c.kind, team: label(c.team), name: name(c.userId) },
  );
  const finalTeams = teamsText(sheet, lang, true, announce);
  await queueAdminGroup(org.id, buildChangeNotice({ lang, items, teamsText: finalTeams }), match.id);
  await keepSheet(sheet, finalTeams, now);
  console.log(`[team-proposal] org ${org.id}: ${changes.length} team change(s) told on match ${match.id}`);
  return 1;
}

// ── An earlier set of teams back, or a pasted one (2026-10-30) ─────────

/**
 * A YES-like reply quoting one of MatchTime's stored sheets
 * (`admin-group-understand.ts`, the approve route): is that sheet the teams
 * as they stand ("same", so the YES is about them), other teams of the same
 * game ("different", so it brings those back and approves nothing), or
 * another game's ("elsewhere", the YES is decided as before)? Facts only.
 */
export async function compareQuotedSheet(orgId: string, quoted: StoredTeamSheet, now: Date): Promise<"same" | "different" | "elsewhere"> {
  const match = await commandMatch(orgId, now);
  if (!match || quoted.matchId !== match.id || quoted.slots.length === 0) return "elsewhere";
  const sheet = await loadSheet(match, null);
  return sheet.slots.every((x) => x.playing) && sameSheet(sidesOf(sheet), quoted.slots) ? "same" : "different";
}

/**
 * RESTORE: the teams of the stored sheet the message replies to. SET: the
 * two sides the teams extractor read from a pasted sheet, each name placed
 * on a confirmed player by the model's pick (`people`). Either way, only when
 * every fact holds (every player on it is in the squad, every confirmed
 * player has a side, the sides are even). An organiser's own sheet (posted
 * untagged, or a tagged SET where the organisers announce, inside the
 * posted-sheet window) replaces the teams in force at once; the latest
 * sheet wins (T452, `setPostedSheet`). Otherwise a proposal needing YES,
 * saying when it is an earlier sheet, and a YES then approves exactly
 * these teams.
 */
async function setWholeSheet(a: {
  orgId: string;
  lang: string | null | undefined;
  command: Extract<TeamCommand, { kind: "restore" | "set" }>;
  messageId: string;
  now: Date;
  quotedSheet?: StoredTeamSheet | null;
  match: MatchRow;
  sheet: Sheet;
  people: PersonPicks | undefined;
  clubNameOf: ReadonlyMap<string, string>;
  announce: boolean;
  /** The organisers' own teams posted untagged (2026-11-27): they
   *  replace the teams in force, no proposal, no sheet kept, nothing said. */
  posted?: boolean;
  senderUserId?: string;
}): Promise<TeamReply> {
  const { lang, now, match, sheet } = a;
  const s = t(lang);
  let target: SheetSide[];
  let earlier: StoredTeamSheet | null = null;
  if (a.command.kind === "restore") {
    const q = a.quotedSheet;
    if (!q || q.matchId !== match.id || q.slots.length === 0) return { outcome: "teams-restore-none", replyText: s.tp_restore_none };
    target = q.slots;
    earlier = q;
  } else {
    const named = [...a.command.red.map((name) => ({ name, team: "RED" as const })), ...a.command.yellow.map((name) => ({ name, team: "YELLOW" as const }))];
    const problems: Array<{ raw: string; res: NameResolution }> = [];
    target = [];
    for (const n of named) {
      const res = resolveSheetName(n.name, sheet.squad, a.people, a.clubNameOf);
      if (res.kind === "one") target.push({ userId: res.userId, team: n.team });
      else if (!problems.some((p) => p.raw === n.name)) problems.push({ raw: n.name, res });
    }
    if (problems.length) {
      if (a.posted) {
        const count = (k: NameResolution["kind"]) => problems.filter((p) => p.res.kind === k).length;
        console.log(
          `[team-proposal] ${a.messageId}: posted teams on match ${match.id} not applied: ${problems.length} name(s) not placed (${count("unknown")} unknown, ${count("ambiguous")} ambiguous, ${count("unsure")} unsure)`,
        );
      }
      return { outcome: "teams-name-unclear", replyText: buildNameProblems(lang, problems, "squad") };
    }
    const seen = new Set<string>();
    const twice = [...new Set(target.filter((x) => (seen.has(x.userId) ? true : (seen.add(x.userId), false))).map((x) => x.userId))];
    if (twice.length) {
      if (a.posted) console.log(`[team-proposal] ${a.messageId}: posted teams on match ${match.id} not applied: ${twice.length} player(s) on both sides`);
      return { outcome: "teams-sheet-invalid", replyText: s.tp_sheet_twice({ names: twice.map((id) => sheet.nameOf.get(id) ?? "?").join(", ") }) };
    }
  }

  const names = (ids: string[]) => ids.map((id) => sheet.nameOf.get(id) ?? "?").join(", ");
  const confirmedIds = sheet.squad.map((p) => p.userId);
  const check = checkSheetFacts({ target: new Map(target.map((x) => [x.userId, x.team])), confirmedIds });
  if (!check.ok) {
    // Names of players no longer in the squad are not on `sheet` yet.
    const gone = check.notPlaying.filter((id) => !sheet.nameOf.has(id));
    if (gone.length) {
      const users = await db.user.findMany({ where: { id: { in: gone } } });
      for (const u of users) sheet.nameOf.set(u.id, u.name ?? "?");
    }
    const lines: string[] = [];
    if (check.notPlaying.length) lines.push(s.tp_sheet_not_playing({ names: names(check.notPlaying) }));
    if (check.missing.length) lines.push(s.tp_sheet_missing({ names: names(check.missing) }));
    if (check.uneven) {
      lines.push(s.tp_sheet_uneven({ redLabel: sheet.labels[0], red: check.uneven.red, yellowLabel: sheet.labels[1], yellow: check.uneven.yellow }));
    }
    console.log(`[team-proposal] ${a.messageId}: ${a.command.kind} on match ${match.id} refused: ${check.notPlaying.length} not playing, ${check.missing.length} missing, ${check.uneven ? "uneven" : "even"}`);
    return { outcome: "teams-sheet-invalid", replyText: lines.join(" ") };
  }

  // The organisers' own teams replace the teams in force, every time, up
  // to kick-off: written if they differ, no YES, nothing kept as a sheet.
  // Posted untagged (2026-11-27): nothing said. Pasted with a tag where the
  // organisers announce the teams (Kemal, 4 Dec, T452): one short reply,
  // never a word about final. Both only for a game within the posted-sheet
  // window, so a recap of the game just played never sets next week's
  // teams; outside it a tagged sheet is a proposal. Where MatchTime
  // announces the teams, the YES is what posts them in the players' group,
  // so a tagged sheet is still a proposal there.
  if (a.posted || (a.command.kind === "set" && a.announce && inPostedTeamsWindow(match, now))) {
    return setPostedSheet({ orgId: a.orgId, lang, messageId: a.messageId, now, match, target, tagged: !a.posted, ...(a.senderUserId ? { senderUserId: a.senderUserId } : {}) });
  }

  // Exactly the teams as they stand: nothing to write.
  if (sheet.slots.every((x) => x.playing) && sameSheet(sidesOf(sheet), target)) {
    const final = match.status === "TEAMS_PUBLISHED";
    const text = final ? await finalText(sheet, lang, now, a.announce) : await propose(sheet, lang, now, a.announce);
    return { outcome: "teams-restore-same", replyText: `${s.tp_restore_same}\n\n${text}` };
  }

  if (a.command.kind === "set") earlier = await earlierSheetLike(match.id, target);

  // Under the per-match slot lock, as every other seat change. Made a
  // proposal again: the match is no longer final until a YES.
  await db.$transaction(async (tx) => {
    await lockTeamSlots(tx as unknown as SlotFillTx, match.id);
    await tx.teamAssignment.deleteMany({ where: { matchId: match.id } });
    await tx.teamAssignment.createMany({ data: target.map((x) => ({ matchId: match.id, userId: x.userId, team: x.team })) });
    if (match.status === "TEAMS_PUBLISHED" || match.status === "UPCOMING") {
      await tx.match.update({ where: { id: match.id }, data: { status: "TEAMS_GENERATED" } });
    }
  });
  const fresh = ((await db.match.findUnique({ where: { id: match.id } })) as unknown as MatchRow) ?? match;
  const after = await loadSheet(fresh, lang);
  const lead = earlier ? s.tp_restored_earlier({ day: dayLabel(lang, earlier.createdAt), time: formatLondon(earlier.createdAt, "HH:mm") }) : s.tp_set_pasted;
  console.log(`[team-proposal] ${a.messageId}: ${earlier ? "an earlier sheet" : "a pasted sheet"} set on match ${match.id}, ${target.length} on the teams, proposed`);
  return { outcome: earlier ? "teams-restored" : "teams-set", replyText: `${lead}\n\n${await propose(after, lang, now, a.announce)}` };
}

/**
 * THE ORGANISERS' OWN TEAMS, POSTED UNTAGGED IN HQ (2026-11-27), or pasted
 * with a tag where the organisers announce the teams (T452, 4 Dec), once
 * every fact holds (`setWholeSheet`). The same write as a pasted sheet when they
 * differ from the teams as they stand, then put in force as a YES puts
 * them (`answerTeamsYes`): the proposal approved by the sender with these
 * teams as the ones told, the match TEAMS_PUBLISHED, so the reminders, the
 * team sheet and the web read them as the teams. A later sheet replaces
 * them the same way, up to kick-off (T452, Kemal 4 Dec 11:44: "the teams
 * can change until the last moment"). So no "Teams ready" proposal, no
 * reminder and no YES follow. Untagged, nothing is said in HQ; tagged
 * (asked of MatchTime), one short line, "Teams updated.", never a word
 * about final. Nothing is posted in the players' group, and no sheet is
 * kept (MatchTime posted none). A pasted squad list waiting for YES is
 * left alone.
 */
async function setPostedSheet(a: {
  orgId: string;
  lang: string | null | undefined;
  messageId: string;
  /** Asked of MatchTime with a tag: answered in one line. */
  tagged: boolean;
  now: Date;
  match: MatchRow;
  target: SheetSide[];
  senderUserId?: string;
}): Promise<TeamReply> {
  const { match, target, now } = a;
  // Everything decided and written under the per-match slot lock, from the
  // rows as they are then (review of #638): whether the teams already are
  // these, the write, the status and the approval with the teams told, so
  // the due-posts poll's change notice and a bench claim cannot interleave.
  const done = await db.$transaction(async (tx) => {
    await lockTeamSlots(tx as unknown as SlotFillTx, match.id);
    // A game that finished meanwhile is never reopened: nothing written.
    const fresh = await tx.match.findUnique({ where: { id: match.id }, select: { status: true } });
    if (!fresh || !(ACTIVE as string[]).includes(fresh.status)) return null;
    const confirmedRows = await tx.attendance.findMany({ where: { matchId: match.id, status: "CONFIRMED" }, select: { userId: true } });
    const confirmed = new Set(confirmedRows.map((r) => r.userId));
    const rows = await tx.teamAssignment.findMany({ where: { matchId: match.id }, orderBy: { id: "asc" } });
    const same =
      rows.every((r) => confirmed.has(r.userId)) && sameSheet(rows.map((r) => ({ userId: r.userId, team: r.team as SheetTeam })), target);
    if (!same) {
      await tx.teamAssignment.deleteMany({ where: { matchId: match.id } });
      await tx.teamAssignment.createMany({ data: target.map((x) => ({ matchId: match.id, userId: x.userId, team: x.team })) });
    }
    await tx.match.updateMany({ where: { id: match.id, status: { in: ACTIVE } }, data: { status: "TEAMS_PUBLISHED" } });
    const after = same ? rows : await tx.teamAssignment.findMany({ where: { matchId: match.id }, orderBy: { id: "asc" } });
    const told: SheetSlot[] = after.map((r) => ({ slotId: r.id, userId: r.userId, team: r.team as SheetTeam, playing: confirmed.has(r.userId) }));
    const approved = { state: "approved", approvedAt: now, approvedByUserId: a.senderUserId ?? null, toldSheet: told as unknown as object };
    await tx.adminTeamProposal.upsert({
      where: { matchId: match.id },
      create: { orgId: a.orgId, matchId: match.id, askedAt: now, ...approved },
      update: approved,
    });
    return { same };
  });
  const s = t(a.lang);
  const kind = a.tagged ? "tagged" : "posted";
  if (!done) {
    console.log(`[team-proposal] ${a.messageId}: ${kind} teams on match ${match.id} not applied: the game is no longer open`);
    return { outcome: "teams-no-match", replyText: a.tagged ? s.tp_game_closed : null };
  }
  console.log(
    `[team-proposal] ${a.messageId}: ${kind} teams set on match ${match.id}, ${target.length} on the teams${done.same ? " (as they stood)" : ""}, in force, ${a.tagged ? "told in HQ" : "nothing said"}`,
  );
  if (a.tagged) return { outcome: "teams-updated", replyText: done.same ? s.tp_restore_same : s.tp_teams_updated };
  return { outcome: done.same ? "teams-posted-same" : "teams-posted", replyText: null };
}

/**
 * The organisers' own teams, posted untagged in HQ (2026-11-27): the two
 * sides the teams extractor read, made the teams of the club's next game
 * when every fact holds, silently. `applied` is false when nothing was
 * written (a name not placed on one confirmed player, someone twice, a
 * confirmed player left out, uneven sides, no game).
 */
export async function setPostedTeams(args: {
  orgId: string;
  red: string[];
  yellow: string[];
  senderUserId: string;
  messageId: string;
  now: Date;
  body?: string;
  senderName?: string | null;
  deps?: TeamProposalDeps;
}): Promise<{ outcome: TeamReplyOutcome; applied: boolean }> {
  // The same facts as the read (`postedTeamsGame`), checked again here so
  // no caller sets the teams of a club MatchTime announces, or a game
  // outside the window.
  if (!(await postedTeamsGame(args.orgId, args.now, args.deps))) return { outcome: "teams-no-match", applied: false };
  const r = await handleTeamCommand({
    orgId: args.orgId,
    lang: null,
    command: { kind: "set", red: args.red, yellow: args.yellow },
    senderUserId: args.senderUserId,
    messageId: args.messageId,
    now: args.now,
    addressed: false,
    posted: true,
    ...(args.body !== undefined ? { body: args.body } : {}),
    ...(args.senderName !== undefined ? { senderName: args.senderName } : {}),
    ...(args.deps ? { deps: args.deps } : {}),
  });
  return { outcome: r.outcome, applied: r.outcome === "teams-posted" || r.outcome === "teams-posted-same" };
}

/** How far either side of a posted sheet its game may kick off (review of
 *  #638): a recap the day after never sets next week's teams. */
export const POSTED_TEAMS_WINDOW_MS = 48 * 60 * 60 * 1000;
const inPostedTeamsWindow = (match: MatchRow, now: Date) => Math.abs(match.date.getTime() - now.getTime()) <= POSTED_TEAMS_WINDOW_MS;

/**
 * Is there a game whose teams an organiser's posted sheet could be? Facts
 * only, read before any model is asked:
 *   - the club's ORGANISERS announce the teams (`listAnnouncer`
 *     "organisers", FNF): in a club where MatchTime announces them, its own
 *     proposal, YES and players' group post stay the way teams are made;
 *   - the club's next game (the one a pasted sheet is for), not completed
 *     or cancelled, kicking off within 48 hours of the message either side
 *     (after kickoff too, until it is completed: FNF's 27 Nov sheet came 3
 *     minutes after kickoff);
 *   - at least two confirmed players.
 */
export async function postedTeamsGame(orgId: string, now: Date, deps?: TeamProposalDeps): Promise<string | null> {
  if (!(await announces(deps, orgId))) return null;
  const match = await commandMatch(orgId, now, { kind: "set", red: [], yellow: [] });
  if (!match || !inPostedTeamsWindow(match, now)) return null;
  const confirmed = await db.attendance.count({ where: { matchId: match.id, status: "CONFIRMED" } });
  return confirmed >= 2 ? match.id : null;
}
