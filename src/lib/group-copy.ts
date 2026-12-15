/**
 * PURE group-post copy. No database, no model, no clock.
 *
 * Both functions here were already pure and already correct; they were
 * simply living in files that import the Prisma client
 * (`message-analyzer.ts` → `./db`, `team-generation.ts` → `./db`), which
 * makes them unreachable from anywhere that must not load Prisma — the
 * Playwright worker process being the one that matters right now
 * (`e2e/sim/group.ts`: "plain SQL via the pg helper — no Prisma in the
 * Playwright process").
 *
 * Moved VERBATIM. Both original modules re-export them, so every
 * existing import keeps working and no call site changed. §13 lists
 * `composeSquadStatusPost()` under "what must not change": *"Already
 * correct. Promoted, not rewritten."* This is the promotion, and the
 * byte-stability the sim suite asserts on is preserved.
 *
 * LANGUAGE (2026-09-17, Phase 2 of MDs/multi-language-design-2026-09-16.md):
 * every builder here takes an optional `lang` and reads its words from
 * `t(lang)` (`src/lib/i18n/`). English is the default and the English
 * bytes are unchanged, which `src/lib/i18n/__tests__/copy-golden.test.ts`
 * proves. A composer that has not been given a language speaks English.
 */
import { t } from "./i18n/t";
import { normaliseLang, type Lang } from "./i18n/lang";
import { GUARD_VOCAB, type ClaimedStatus, type GuardVocab } from "./i18n/guard-vocab";
import type { SwapRefusal } from "./team-slot-swap";
import { VENUE_WORDS_OUTCOMES } from "./venue-from-words-rules";

/**
 * Deterministic, server-composed squad+bench status post. Used for EVERY
 * squad-state reply (§10 step 4, 2026-09-01; before that, only when a
 * batch produced multiple of them). Computed from a FRESH DB snapshot
 * taken AFTER every attendance write in the batch has been applied — so
 * it can never contradict itself or the database (Kemal's chosen design,
 * 2026-06-12: "examine all messages in the window as a whole, then post
 * ONE clear message with the latest squad and bench").
 */
export function composeSquadStatusPost(args: {
  confirmed: string[];
  bench: string[];
  maxPlayers: number;
  lang?: Lang | string | null;
  /** The match this squad is for, "Fri 30 Oct, 20:30" (2026-10-23, FNF:
   *  a dateless list on a cancelled Friday was read as that night's). */
  matchLabel?: string | null;
  /** This week's match is cancelled: its day, "Fri 23 Oct". The post
   *  leads with that (`cancelled-match-notice.ts`). */
  cancelledDayLabel?: string | null;
  /** No squad limit (open-squad.ts). `maxPlayers` is then the game's
   *  minimum (or the count, when above it): no "of N", never "full", and
   *  a 🥁 only for a player still needed to play. */
  openSquad?: boolean;
}): string {
  const { confirmed, bench } = args;
  const maxPlayers = args.openSquad ? Math.max(args.maxPlayers, confirmed.length) : args.maxPlayers;
  const s = t(args.lang);
  const need = Math.max(0, maxPlayers - confirmed.length);
  const lead = s.squad_status_lead({
    withBench: bench.length > 0,
    confirmed: confirmed.length,
    maxPlayers,
    need,
    matchLabel: args.matchLabel,
    ...(args.openSquad ? { openSquad: true } : {}),
  });
  const post = [lead, "", buildSlotRosterBlock({ header: s.playing_header, confirmed, bench, maxPlayers, lang: args.lang })].join("\n");
  return withCancelledLine(post, args.cancelledDayLabel, args.lang);
}

/** The squad post, or the team sheet that replaces it, with "this week's
 *  match is cancelled" above it when it is. One place, so the roster and
 *  the line-ups cannot disagree about saying it. */
export function withCancelledLine(post: string, cancelledDayLabel: string | null | undefined, lang?: Lang | string | null): string {
  if (!cancelledDayLabel) return post;
  return `${t(lang).squad_status_cancelled({ dayLabel: cancelledDayLabel })}\n\n${post}`;
}

/**
 * The squad as one row per PLACE: the header, the confirmed names in
 * order, a 🥁 for every place still open, then the numbered bench. The
 * reply path's squad post (`composeSquadStatusPost`) and the scheduled
 * chase (`buildChaseRosterBlock`, chase-lead.ts) both render it here, so
 * the two lists cannot drift apart. The header is the caller's.
 */
export function buildSlotRosterBlock(args: {
  header: string;
  confirmed: readonly string[];
  bench: readonly string[];
  maxPlayers: number;
  lang?: Lang | string | null;
}): string {
  const { confirmed, bench, maxPlayers } = args;
  const lines = [args.header];
  for (let i = 0; i < maxPlayers; i++) {
    lines.push(i < confirmed.length ? `${i + 1}. ${confirmed[i]}` : `${i + 1}. 🥁`);
  }
  if (bench.length > 0) {
    lines.push("", t(args.lang).bench_header({ count: bench.length }));
    bench.forEach((n, i) => lines.push(`${i + 1}. ${n}`));
  }
  return lines.join("\n");
}

/**
 * Pure formatter for the group "teams" post. Single source of truth for
 * the message layout, shared by `generateTeamsForMatch` (after balancing)
 * and the analyze route's "show the teams again" re-post path (which
 * reads the EXISTING assignments verbatim — no balancer). Keep the output
 * byte-stable: the sim suite asserts on its substrings.
 */
export function formatTeamsPost(args: {
  redLabel: string;
  yellowLabel: string;
  red: { name: string; note?: string }[];
  yellow: { name: string; note?: string }[];
  kickoff: string;
  venue: string;
  lang?: Lang | string | null;
  /**
   * The closing line. DEFAULTED to `s.teams_post_footer`, not required,
   * and that is deliberate: every shipped caller keeps the words it has
   * always sent, and the sim suite asserts on them. Only the 2026-09-15
   * replacement post overrides it, because "reply `swap X with Y`" is
   * the wrong instruction on a post whose whole subject is a swap that
   * has already happened — the owner asked for "if then the team that
   * somebody is not happy with the new team then the admin may ask to
   * regenerate the teams".
   *
   * The caller passes an ALREADY-TRANSLATED line (it reads the same
   * string table this does), so this stays a pure formatter and there is
   * no second place that decides which language the footer is in.
   */
  footer?: string;
  /**
   * Confirmed players who are on NEITHER side (Sutton FC, 8 Dec 2026: two
   * joined after 6 v 6 was made and the list listed only the teams). Their
   * names print under "Not on a team yet: ..." above the footer. Empty or
   * absent: the post is byte for byte what it was.
   */
  unassigned?: string[];
  /**
   * Somebody in `unassigned` joined in this very batch (review of
   * 8238395b): the organisers' instruction goes under the list line, once.
   * The names are already on the line above, so they are not said again.
   */
  remakeHint?: boolean;
}): string {
  const s = t(args.lang);
  const unassignedBlock =
    args.unassigned && args.unassigned.length > 0
      ? `${s.teams_unassigned_line({ names: args.unassigned })}${args.remakeHint ? `\n${s.teams_unassigned_remake}` : ""}\n\n`
      : "";
  // `note` renders as a trailing parenthetical on the player's own line
  // ("7. Shahrokh  (replacing Wasim)"), which is the owner's shape: "when
  // displaying those teams, it should indicate Wasim is replaced with
  // Shakruh in the respective team". Two spaces before it so the mark
  // reads as an aside rather than part of the name. The note's WORDS are
  // the caller's, from the string table, for the same reason `footer`'s
  // are.
  const listFor = (arr: { name: string; note?: string }[]) =>
    arr.map((p, i) => `${i + 1}. ${p.name}${p.note ? `  (${p.note})` : ""}`).join("\n");
  return (
    `${s.teams_post_header({ kickoff: args.kickoff, venue: args.venue })}\n\n` +
    `*${args.redLabel}*:\n${listFor(args.red)}\n\n` +
    `*${args.yellowLabel}*:\n${listFor(args.yellow)}\n\n` +
    unassignedBlock +
    (args.footer ?? s.teams_post_footer)
  );
}

/**
 * Row 43: the "Squad complete" post, the moment the confirmed count
 * reaches the cap. Extracted VERBATIM from `squad-announce.ts` on
 * 2026-09-17 so the golden snapshot can pin its bytes; that module still
 * owns the atomic claim and the `BotJob`, this owns only the words.
 *
 * `kickoffLabel` is the London day-and-time label the caller formats
 * ("Tue 22 Sept 21:30"); `benchInvite` is `buildSquadCompleteBenchInvite()`
 * when the org's bench feature is on, else null (same message, never a
 * second post: Kemal 2026-09-16). Names may be missing on a row and are
 * printed as "(unnamed)", exactly as before.
 */
export function buildSquadCompletePost(args: {
  maxPlayers: number;
  activityName: string;
  kickoffLabel: string;
  confirmed: Array<string | null>;
  bench: Array<string | null>;
  benchInvite: string | null;
  lang?: Lang | string | null;
}): string {
  const s = t(args.lang);
  const roster = args.confirmed.map((n, i) => `${i + 1}. ${n ?? s.unnamed}`).join("\n");
  // Bench shown in EVERY squad display, all orgs (Kemal 2026-06-12): a
  // benched player scanning the "squad complete" post must see their
  // name rather than wonder if they were dropped.
  const benchBlock =
    args.bench.length > 0
      ? `\n\n${s.bench_header({ count: args.bench.length })}\n${args.bench
          .map((n, i) => `${i + 1}. ${n ?? s.unnamed}`)
          .join("\n")}`
      : "";
  const invite = args.benchInvite ? `\n\n${args.benchInvite}` : "";
  return (
    `${s.squad_complete_header({ maxPlayers: args.maxPlayers, activityName: args.activityName, kickoffLabel: args.kickoffLabel })}\n\n` +
    `${s.playing_header}\n${roster}${benchBlock}\n\n${s.squad_complete_signoff}${invite}`
  );
}

// ── §10 step 4 — COMPOSITION ───────────────────────────────────────────
//
// "Every outgoing message is composed from the database AFTER the writes
// land. `composeSquadStatusPost()` is the model; generalise it. Numbers
// and names are never model-authored, so they cannot be wrong, so
// nothing needs to check them afterwards" (§6.4).
//
// What follows is the trigger and the rule. It replaces five regex
// post-processors that each patched the model's words after it had
// already written the wrong ones:
//
//   enforceCanonicalRoster        message-analyzer.ts, 140 lines
//   rewriteOverconfidentPromotion message-analyzer.ts
//   the promotion strip inside it, and the offer-independent one in
//                                 the analyze route
//   the squad-status collapse     the analyze route
//
// None of them could do anything about a lie in a shape they did not
// match. Composition does not match shapes: whatever the model wrote
// about the squad is DISCARDED and the post is built from the rows.

/** The token the analyzer prompt asks the model to emit where a roster
 *  would have gone. The model no longer writes rosters, counts or bench
 *  lists; it writes the human half and marks the spot. Detection does
 *  NOT depend on it — a disobedient model that writes a roster anyway is
 *  caught by `displaysSquadState` — so this is an optimisation (fewer
 *  output tokens), never a load-bearing contract. */
export const SQUAD_POST_MARKER = "[SQUAD]";

const SQUAD_POST_MARKER_RE = /\[SQUAD\]/gi;

export interface SquadTruth {
  /** CONFIRMED rows, in position order, as the database has them. */
  confirmed: string[];
  /** BENCH rows, in position order. */
  bench: string[];
  /** PRINT-ONLY lines for `confirmed` and `bench`, same order and length
   *  (`loadPlayerNames().display`: a partner guest is "C1 (Friday MT
   *  Community)", 2026-10-22). Only the composed post reads them; every
   *  check above matches the plain names. Absent: the plain names print. */
  confirmedDisplay?: string[];
  benchDisplay?: string[];
  /** The places; for an OPEN SQUAD (open-squad.ts) the game's minimum or
   *  the count, whichever is more, so "need N more" means "to play" and no
   *  count above it reads as impossible. */
  maxPlayers: number;
  /** No squad limit: the post says "N in", never "of N" or "full". */
  openSquad?: boolean;
  /** Every name the group knows — active members plus anyone on this
   *  match. Used ONLY to decide whether a capitalised word in the reply
   *  is a person, so that "adding Tuesday to the calendar" is not read
   *  as registering a player called Tuesday. The corpus grader applies
   *  the same restriction ("only judge claims about people this world
   *  knows about"). */
  knownNames?: string[];
  /**
   * THE TEAM SHEET, WHEN THERE IS ONE (2026-09-15).
   *
   * Present only once the teams have been generated, and when it is
   * present the composed post is the LINE-UPS rather than the roster.
   * The owner, after MatchTime posted the fourteen names twice in a row
   * an hour after announcing the teams: "I don't think we should even
   * mention the squad because if the teams are generated, all match time
   * need to do is to declare the teams again… There is no point listing
   * all the 14 players after the teams were announced."
   *
   * ⚠️ AN EMPTY SHEET IS NOT A SHEET. `formatTeamsPost` over two empty
   * arrays renders a team post with no players under either heading —
   * the shape the 2026-09-06 sweep caught — so both sides empty falls
   * back to the roster. The caller is not trusted to have filtered it.
   *
   * OPTIONAL, and every existing caller that omits it gets byte-for-byte
   * what it gets today. That is the regression that matters: before the
   * teams exist, nothing about the squad post changes.
   */
  teams?: {
    /** Display names, in sheet order, on each side. */
    red: string[];
    yellow: string[];
    /** `resolveTeamLabels`' output — a match may carry custom labels, so
     *  "Red" and "Yellow" are never hardcoded here. */
    labels: [string, string];
    kickoff: string;
    venue: string;
    /** Confirmed players on neither side, printed names in squad order
     *  (8 Dec 2026). Absent or empty: the post reads as before. */
    unassigned?: string[];
    /** A player on `unassigned` joined in this batch: the post carries the
     *  organisers' remake instruction under the list line (review of 8238395b). */
    remakeHint?: boolean;
  } | null;
  /** The match the squad is for, "Fri 30 Oct, 20:30" (2026-10-23, FNF).
   *  Absent: the post reads as it always has. */
  matchLabel?: string | null;
  /** This week's match is cancelled: its day, "Fri 23 Oct"
   *  (`cancelled-match-notice.ts`). The post leads with it. */
  cancelledDayLabel?: string | null;
}

/** Leaderboard rows also use "N. <name>" numbering but carry stats
 *  markers ("— 4/4 (100%)", "— 2 wins", "— 1042", percent signs,
 *  "votes"). A stats answer is never squad state and must never be
 *  replaced by a squad post (Kemal flagged 2026-05-14 when "top 3 most
 *  consistent" turned into the upcoming squad list). */
function isLeaderboardLine(s: string): boolean {
  return (
    /\s—\s/.test(s) || // em-dash separator the leaderboard formatter uses
    /\d+\s*%/.test(s) || // "(96%)"
    /\b(?:wins?|votes?|matches?)\b/i.test(s) || // "2 wins", "5 of 11 votes"
    // The Turkish nouns of the same rows: "4 maç", "2 galibiyet", "5 oy".
    // `(?<!\p{L})…(?!\p{L})` and not `\b`: `\b` is ASCII-only, so "maç"
    // (ç is not a `\w`) would never end on a boundary. Added 2026-09-17
    // for the Turkish stats answer; `unicode-guards.test.ts` pins it.
    // "kez" (times) joined on 2026-09-23 for the Man of the Match row
    // ("1. Sait Demir: 4 kez").
    /(?<!\p{L})(?:maç|galibiyet|oy|kez)(?!\p{L})/iu.test(s) ||
    /\b\d+\/\d+\s*\(/.test(s) // "4/4 (100%)" — attendance pattern
  );
}

/**
 * Does this reply DISPLAY squad state — a numbered roster, a squad/bench
 * header, an "N/M" count claim, or a bench-emptiness claim?
 *
 * Moved from `message-analyzer.ts` (`looksLikeSquadStateReply`) with its
 * rules unchanged. Its job changed, though: it used to select the
 * replies that collapse into one post when there were two or more, and
 * now it selects the replies that are composed from the database — of
 * which there is at most one per batch either way.
 */
/**
 * THE INTENTS THE SQUAD-COMPOSITION PASS NEVER TOUCHES.
 *
 * `route.ts` runs `composeSquadStateReply` over every owner reply and
 * replaces anything that looks like a roster with the upcoming squad.
 * The two team posts have always been skipped by intent, because two
 * numbered lists under two headings ARE a roster to that check. The
 * stats answers join them on 2026-09-23 for the same reason: a
 * leaderboard is a numbered list of players, and the grounded generic
 * answer is model-written, so nothing guarantees its rows carry a
 * leaderboard marker. "Top 3 most consistent" becoming the squad list
 * is the 2026-05-14 incident.
 *
 * `stats_link` joined later the same day, when "@Match Time my stats"
 * started saying a line in the group (`buildStatsLinkSentLine`) instead
 * of only reacting 📊. The line names the asker and holds no list, so the
 * shape checks leave it alone today (pinned in
 * `stats-link-sent-line.test.ts`); it is skipped by intent as well so
 * that stays true whatever the wording becomes.
 */
export const STATS_ANSWER_INTENTS: ReadonlySet<string> = new Set([
  "stats_table",
  "stats_generic",
  "stats_clarification",
  "stats_clarified",
  "stats_link",
]);

const TEAM_POST_INTENTS: ReadonlySet<string> = new Set(["generate_teams_request", "show_teams_request"]);

/** PURE. The make-teams and show-teams replies (`squad-post-carrier.ts`). */
export function isTeamPostIntent(intent: string | null | undefined): boolean {
  return !!intent && TEAM_POST_INTENTS.has(intent);
}

/**
 * The intent of the UNIFIED answer (2026-11-10, `pipeline/unified-answer.ts`;
 * the only answer to an "anything else" question since 2026-11-18, when the
 * open answer's `open_answer` and the organisers-mode space answer's
 * `organisers_space` went with the other question categories). Model-written,
 * so a suggested line-up or a list of regulars would read as a roster to the
 * squad-composition pass and be swapped for the real squad: skipped by
 * intent. EXEMPT from the organisers-mode net
 * (`passesOrganisersNet`, 2026-11-11): in a club whose organisers post the
 * list its context names nobody in the squad or on the bench, and the
 * answer turns a reply that copies the squad from the chat into the
 * organisers' line itself (`reproducesSquad`). The net, which reads any
 * numbered list as squad state, had swallowed a ratings table and a count.
 */
export const UNIFIED_ANSWER_INTENT = "unified_answer";

/** PURE. Does the squad-composition pass skip a reply with this intent?
 *  `help` (2026-10-16): the help explainer, which a how-it-works question
 *  now reaches through the pipeline; its "Squad & availability" heading
 *  would otherwise be read as a squad post and replaced by the roster.
 *  The pitch set by words (2026-10-28, `VENUE_WORDS_OUTCOMES`): its
 *  numbered list of places is not a squad list. */
export function skipsSquadComposition(intent: string | null | undefined): boolean {
  if (!intent) return false;
  // Several admin actions join their intents with "+" (2026-11-23): one
  // part that skips (the pitch's list of places) skips the reply.
  return intent.split("+").some(
    (part) =>
      TEAM_POST_INTENTS.has(part) ||
      STATS_ANSWER_INTENTS.has(part) ||
      part === "help" ||
      part === UNIFIED_ANSWER_INTENT ||
      (VENUE_WORDS_OUTCOMES as readonly string[]).includes(part),
  );
}

/**
 * THE GROUP LINE FOR "@Match Time my stats" (2026-09-23, row 164).
 *
 * The asker's stats link goes to them by DM. The group used to see only
 * a 📊 react, and Kemal, an admin, did not realise a DM had gone out:
 * "It's better to say a line that the stats went by DM rather than a
 * stats icon." So the group hears this line instead, and no react.
 *
 * Addressed to the asker by FIRST name. A name that is really a phone
 * number is never printed in the group (the same rule as
 * `guest-name-ask.ts`), so it falls back to the line without a name.
 *
 * It says "I'm sending", not "I've sent": the DM is a queued `BotJob`
 * the Pi sends a moment after this posts. The analyze route only calls
 * this once the job is queued (`sendOwnStatsLink` returns it then and
 * only then), so the line never promises a DM that was not going to go.
 *
 * No number, rating or stat, ever: those are the asker's, and stay in
 * the DM.
 */
export function buildStatsLinkSentLine(p: { name: string | null; lang?: Lang | string | null }): string {
  const first = (p.name ?? "").trim().split(/\s+/)[0] ?? "";
  const usable = first && !/^[+\d][\d\s()+-]*$/.test(first) ? first : null;
  return t(p.lang).stats_link_sent({ firstName: usable });
}

export function displaysSquadState(text: string, lang?: Lang | string | null): boolean {
  const v: GuardVocab = GUARD_VOCAB[normaliseLang(lang)];
  const lines = text.split("\n");
  // Stats/leaderboard replies — never squad state, never composed over.
  if (lines.some((l) => /^\s*\d+\.\s+\S/.test(l) && isLeaderboardLine(l))) {
    return false;
  }
  // (a) A numbered roster run of 2+ lines. Language-free.
  let run = 0;
  for (const l of lines) {
    if (/^\s*\d+\.\s+\S/.test(l)) {
      run++;
      if (run >= 2) return true;
    } else {
      run = 0;
    }
  }
  // (b) Squad/bench display headers, in the group's language.
  if (v.headers.test(text)) return true;
  // (c) A count claim alongside squad vocabulary.
  if (/\b\d+\/\d+\b/.test(text) && v.squadWords.test(text)) return true;
  if (v.benchEmpty.test(text)) return true;
  return false;
}

// `CLAIM_NAME` and the move-claim patterns moved to `./i18n/guard-vocab.ts`
// on 2026-09-17 (Phase 2 slice 3), one entry per language. The English
// entry is those patterns byte for byte; the first seven still mirror the
// corpus grader's `claimedMoves` (`e2e/corpus/grade.ts`), which gained
// Turkish patterns in the same change.

/** Which row does the database have for the person this claim names?
 *  `null` when the claim is not about anyone the group knows.
 *  A single token matches any part of a full name: the model writes
 *  "Greg", "Gale" and "Greg Gale" for the same person, and the pattern
 *  that spotted the claim only ever captures one token. */
function statusOfClaimedName(name: string, truth: SquadTruth): ClaimedStatus | null {
  const known = truth.knownNames ?? [...truth.confirmed, ...truth.bench];
  const lower = name.toLowerCase();
  const match = known.find(
    (n) =>
      n.toLowerCase() === lower ||
      n
        .trim()
        .split(/\s+/)
        .some((part) => part.length >= 3 && part.toLowerCase() === lower),
  );
  if (!match) return null;
  const inList = (list: string[]) => list.some((n) => n.toLowerCase() === match.toLowerCase());
  if (inList(truth.confirmed)) return "CONFIRMED";
  if (inList(truth.bench)) return "BENCH";
  return "DROPPED"; // no row (or a dropped one) — either way, not playing.
}

/**
 * Does this reply assert something about the squad that the database
 * does not support — a move nobody made, a count that is not the count,
 * a "need N more" that is not what is needed?
 *
 * This is the S7 property (Erdal, `bef5252`, 2026-05-15: the bot
 * announced "Erdal goes on the bench" with no write behind it) turned
 * into a trigger. It never edits the sentence; it decides that the
 * database, not the model, gets to describe the squad.
 */
export function contradictsSquadState(
  text: string,
  truth: SquadTruth,
  lang?: Lang | string | null,
): boolean {
  const v: GuardVocab = GUARD_VOCAB[normaliseLang(lang)];
  // A stats answer's numbers are not squad claims. "Kemal — 4/14 (29%)"
  // is an attendance record, and on a 14-a-side match the count check
  // below would read it as a squad count that disagrees with the rows —
  // and then replace a leaderboard with a squad post, which is a worse
  // version of the 2026-05-14 bug this whole exclusion exists for.
  // Move claims are still judged: they are about a named person's row
  // and mean the same thing wherever they appear.
  const isStatsAnswer = text
    .split("\n")
    .some((l) => /^\s*\d+\.\s+\S/.test(l) && isLeaderboardLine(l));

  for (const [re, claimed] of v.moveClaims) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const name = m[1];
      if (!name) continue;
      const actual = statusOfClaimedName(name, truth);
      if (actual === null) continue; // not a person this group knows
      if (actual !== claimed) return true;
    }
  }
  if (isStatsAnswer) return false;
  // A count against this match's capacity, e.g. "we're still 13/14".
  const countRe = new RegExp(`\\b(\\d+)\\s*/\\s*${truth.maxPlayers}\\b`, "g");
  for (const m of text.matchAll(countRe)) {
    if (Number(m[1]) !== truth.confirmed.length) return true;
  }
  // "need 2 more" / "need *2 more*" against the real shortfall.
  const need = Math.max(0, truth.maxPlayers - truth.confirmed.length);
  // Number words in the group's language; `toLocaleLowerCase("tr")` so
  // a Turkish "Üç" folds to "üç" and never to "üc" or "üç" with a dot.
  const lower = (raw: string) => raw.toLocaleLowerCase(normaliseLang(lang) === "tr" ? "tr" : "en");
  v.need.lastIndex = 0;
  for (const m of text.matchAll(v.need)) {
    const raw = lower(m[1]);
    const n = v.numberWords[raw] ?? Number(raw);
    if (n !== need) return true;
  }
  // Slot prose against the same shortfall (RC3 of 2026-06-12: the count
  // was patched to "14/14" and "— one slot open" survived next to it).
  if (need > 0) {
    if (v.full.test(text)) return true;
  }
  v.slots.lastIndex = 0;
  for (const m of text.matchAll(v.slots)) {
    const raw = lower(m[1]);
    const n = v.oneWords.includes(raw) ? 1 : (v.numberWords[raw] ?? Number(raw));
    if (n !== need) return true;
  }
  // A total that cannot be true — "15 players" on a 14-player match.
  // The old cap rewrote these numbers in place; the composer replaces
  // the whole reply, so it asks for squad vocabulary too: "covered 6
  // players" in a payment ack is not a claim about the squad.
  if (v.totalContext.test(text)) {
    v.total.lastIndex = 0;
    for (const m of text.matchAll(v.total)) {
      if (Number(m[1]) > truth.maxPlayers) return true;
    }
  }
  return false;
}

/**
 * THE ONE POST THE DATABASE COMPOSES, whichever of the two it is.
 *
 * Before the teams are generated: the roster, unchanged. After: the
 * line-ups. Written as one function so there is a single place where
 * that choice is made — a second copy of the `truth.teams` test is how
 * the reply and the batch post start disagreeing about which post this
 * group gets.
 *
 * A sheet with nobody on either side is NOT a sheet. `formatTeamsPost`
 * over two empty arrays renders a team post with empty headings (the
 * 2026-09-06 sweep caught that shape once already), and a caller that
 * loaded zero assignments has told us the teams do not exist.
 */
function composeSquadTruthPost(truth: SquadTruth, lang?: Lang | string | null): string {
  // NOT `t`: that is the string-table accessor this module imports, and
  // shadowing it here is how the line-ups would quietly come out in
  // English for a Turkish group.
  const sheet = truth.teams;
  if (sheet && sheet.red.length + sheet.yellow.length > 0) {
    return withCancelledLine(
      formatTeamsPost({
        redLabel: sheet.labels[0],
        yellowLabel: sheet.labels[1],
        red: sheet.red.map((name) => ({ name })),
        yellow: sheet.yellow.map((name) => ({ name })),
        kickoff: sheet.kickoff,
        venue: sheet.venue,
        lang,
        unassigned: sheet.unassigned,
        remakeHint: sheet.remakeHint,
      }),
      truth.cancelledDayLabel,
      lang,
    );
  }
  return composeSquadStatusPost({
    confirmed: truth.confirmedDisplay ?? truth.confirmed,
    bench: truth.benchDisplay ?? truth.bench,
    maxPlayers: truth.maxPlayers,
    lang,
    matchLabel: truth.matchLabel,
    cancelledDayLabel: truth.cancelledDayLabel,
    ...(truth.openSquad ? { openSquad: true } : {}),
  });
}

/** Did the model ask for the squad post to be appended here? */
export function wantsSquadPost(text: string): boolean {
  SQUAD_POST_MARKER_RE.lastIndex = 0;
  return SQUAD_POST_MARKER_RE.test(text);
}

/**
 * Last-mile cleanup: the marker must never be posted to a group.
 * `composeSquadStateReply` removes it on every path it takes, but it
 * only runs when there is a match to compose from. Ask "who's playing?"
 * in a group with no upcoming match and the model still emits the
 * marker it was told to emit, and without this the group would read a
 * literal "[SQUAD]".
 *
 * Returns "" when the marker was the whole reply — the caller then says
 * nothing rather than sending an empty message.
 */
export function stripSquadPostMarker(text: string): string {
  if (!wantsSquadPost(text)) return text;
  return text.replace(SQUAD_POST_MARKER_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * THE RULE. Given the model's reply and the database's truth, return the
 * text the group actually gets.
 *
 *   - A reply that neither shows squad state nor contradicts it, and did
 *     not ask for a squad post, is returned untouched. MatchTime's acks,
 *     answers and banter are not this function's business.
 *   - Otherwise the squad post is composed from `truth`, and everything
 *     the model wrote about the squad is dropped — not patched, dropped.
 *   - The model's LEAD survives (the reason someone is out, the ask, the
 *     server-computed format-switch line) but only while it makes no
 *     claim of its own. A lead that states a count would put two counts
 *     one line apart, which is RC1 of the 2026-06-12 incident.
 *
 * `composed: true` means the group is getting the database's words. The
 * analyze route uses it to keep exactly one such post per batch.
 *
 * ── AND ONCE THE TEAMS EXIST, THOSE WORDS ARE THE LINE-UPS ───────────
 *
 * 2026-09-15: with a sheet on the table the composed post is
 * `formatTeamsPost`, not the fourteen-name roster. The TRIGGER is
 * unchanged — the same replies are recognised and replaced, so the S7
 * property ("never announce a move the database did not make") holds
 * exactly as before — what changed is which database-composed post
 * lands in their place. The teams are a strictly more useful answer to
 * every question the roster answered, and the owner asked for the
 * roster to stop once they are out.
 */
export function composeSquadStateReply(
  reply: string,
  truth: SquadTruth,
  lang?: Lang | string | null,
): { text: string; composed: boolean } {
  const wanted = wantsSquadPost(reply);
  const lead = wanted ? reply.replace(SQUAD_POST_MARKER_RE, "").trim() : reply;
  if (!wanted && !displaysSquadState(reply, lang) && !contradictsSquadState(reply, truth, lang)) {
    return { text: reply, composed: false };
  }
  const post = composeSquadTruthPost(truth, lang);
  const keepLead =
    wanted &&
    lead.length > 0 &&
    !displaysSquadState(lead, lang) &&
    !contradictsSquadState(lead, truth, lang);
  return { text: keepLead ? `${lead}\n\n${post}` : post, composed: true };
}

/**
 * ── No time of day in a scheduled post ─────────────────────────────
 *
 * The two builders below are the static group posts that used to open
 * with "Morning all". They no longer open with any time of day, and
 * nothing that fires on a schedule should.
 *
 * Why: the scheduler decides WHEN a post is due, but the Pi decides when
 * it actually goes out. A released claim, a rate-limited DM queue or a
 * bot coming back from an outage can push a post hours past its window
 * — on 2026-09-16 the rating promo opened "🎯 Morning all" at 16:05
 * London because the rating claims were re-issued after an outage. A
 * greeting that is right 95% of the time and wrong the other 5% is
 * worse than no greeting: the 5% is what the group screenshots. Kemal's
 * standing rule from the 2026-09-04 "Quick 5pm update" incident is the
 * short version — "we don't need the time on the updates".
 *
 * The fix is to drop the time, not to compute it. A clock-aware
 * greeting would be correct more often and would still be a thing that
 * can be wrong, for no gain: nobody needs to be told what part of the
 * day it is.
 */

/**
 * The group post that follows the rating DMs.
 *
 * Fires on the first tick after the LAST rating DM has landed, which is
 * any hour from 08:00 London onward on a day after the match (the window
 * is 6-36h past kickoff). The match is therefore named by its DATE, not
 * as "last night's": a Saturday lunchtime kickoff gets this post on
 * Sunday morning, when "last night" is simply false.
 *
 * `matchDateLabel` is the London-formatted match date, e.g. "Tue 15 Sep"
 * — the same `EEE d MMM` label the rating DM itself uses.
 */
export function buildRatePromoPost(args: {
  activityName: string;
  matchDateLabel: string;
  lang?: Lang | string | null;
  /** The club's FIRST rating post (`isFirstRatePromo`): the long one,
   *  which says what the ratings are for (Kemal, 2026-11-03). `momVote`
   *  false when the organisers choose MoM: the MoM sentence is dropped.
   *  Absent: today's short post, byte for byte. */
  firstTime?: { mvpLabel: string; momVote: boolean };
}): string {
  if (args.firstTime) {
    return t(args.lang).rate_promo_first({
      activityName: args.activityName,
      matchDateLabel: args.matchDateLabel,
      mvpLabel: args.firstTime.mvpLabel,
      momVote: args.firstTime.momVote,
    });
  }
  return t(args.lang).rate_promo({ activityName: args.activityName, matchDateLabel: args.matchDateLabel });
}

/**
 * A rating post's SentNotification key: `<matchId>:rate-promo` in the
 * group or the organisers' admin group, `<matchId>:rate-promo:<adminId>`
 * when relayed to an organiser by DM.
 */
export function isRatePromoKey(key: string): boolean {
  return /:rate-promo(?::|$)/.test(key);
}

/**
 * Has this club never had a rating post? `keys` is the club's sent
 * history (every SentNotification key of its matches, plus anything
 * already queued this poll). True only when none of them is a rating
 * post, so once a club has had one it gets the short post for ever; a
 * mute writes nothing, so it cannot make a club "first" again.
 */
export function isFirstRatePromo(keys: Iterable<string>): boolean {
  for (const k of keys) if (isRatePromoKey(k)) return false;
  return true;
}

/**
 * Static fallback for the match-day chase (the one scheduled for the
 * 8-9am London window) when the model compose path is unavailable.
 * Keeps the sun emoji and the ask; drops the "Morning all" greeting.
 */
export function buildMatchDayChaseFallback(args: {
  need: number;
  activityName: string;
  lang?: Lang | string | null;
}): string {
  return t(args.lang).match_day_chase_fallback({ need: args.need, activityName: args.activityName });
}

// ── Extracted verbatim on 2026-09-17 (Phase 2 slice 2) so the golden ──
// snapshot can pin them; the owning modules keep the database work.

/** Row 64: the admin "switch format" announcement (`app/actions/matches.ts`).
 *  `kickoffLine` is `renderKickoffMoveLine`'s output ("" when the kickoff
 *  did not move); names missing on a row print as "?", as they always did. */
export function buildFormatSwitchAnnouncement(args: {
  sportName: string;
  maxPlayers: number;
  kickoffLine: string;
  playing: Array<string | null>;
  bench: Array<string | null>;
  lang?: Lang | string | null;
}): string {
  const s = t(args.lang);
  const playerLines = args.playing.map((n, i) => `${i + 1}. ${n ?? "?"}`).join("\n");
  const benchLines = args.bench.length
    ? `\n\n${s.format_switch_bench_header}\n` + args.bench.map((n, i) => `${i + 1}. ${n ?? "?"}`).join("\n")
    : "";
  return (
    `${s.format_switch_header({ sportName: args.sportName, maxPlayers: args.maxPlayers })}\n` +
    (args.kickoffLine ? `${args.kickoffLine}\n` : "") +
    `\n${s.format_switch_playing_header({ confirmed: args.playing.length, maxPlayers: args.maxPlayers })}\n${playerLines || s.roster_nobody_yet}` +
    benchLines
  );
}

/** Row 65: the admin "cancel match" announcement. `whenLabel` is the
 *  London "EEE d MMM 'at' HH:mm" label. */
export function buildMatchCancelledAnnouncement(args: {
  activityName: string;
  whenLabel: string;
  lang?: Lang | string | null;
}): string {
  return t(args.lang).match_cancelled({ activityName: args.activityName, whenLabel: args.whenLabel });
}

/** Rows 123 to 126: the group's reply to an admin recruit ask, from what
 *  `inviteRecentPlayers` actually did (`analyze/route.ts`). `reason` is
 *  the lib's own sentence for the full-squad and no-match cases. */
export function buildRecruitAckReply(
  r: {
    ok: boolean;
    reason?: string | null;
    invited?: number | null;
    matchName?: string | null;
    need?: number | null;
    alreadyInvited?: number | null;
  },
  lang?: Lang | string | null,
): string {
  const s = t(lang);
  const matchName = r.matchName ?? "";
  if (!r.ok) return r.reason ?? s.recruit_failed;
  if (r.invited && r.invited > 0) {
    return s.recruit_invited({ invited: r.invited, matchName, need: r.need ?? null });
  }
  if (r.reason) return r.reason;
  if (r.alreadyInvited && r.alreadyInvited > 0) return s.recruit_already_pinged({ matchName });
  return s.recruit_nobody_new({ matchName });
}

/** Row 127: the two-team sheet the swap replies end with. Unlike
 *  `formatTeamsPost` the labels carry no colon, and a missing name is "?". */
/**
 * The names on each side of a team sheet read from `TeamAssignment`
 * rows, in the order given (sheet order is `id: asc`).
 *
 * A holder who is not CONFIRMED is printed as an OPEN SLOT, never by
 * name. Sutton FC, 2026-09-29: the sheet re-declared at 07:57 still
 * named Abid on Red forty minutes after he had said he was out, because
 * nobody had inherited his slot yet and every printer read the row's
 * name. The slot is real and the next arrival takes it; the name on it
 * is not. `pipeline/compose.ts` applies the same rule to the projected
 * state.
 */
export function teamSheetNames(
  rows: Array<{ userId: string; team: "RED" | "YELLOW" | string; name: string | null }>,
  playingIds: ReadonlySet<string>,
  lang?: Lang | string | null,
): { red: string[]; yellow: string[] } {
  const s = t(lang);
  const shown = (r: { userId: string; name: string | null }) =>
    playingIds.has(r.userId) ? (r.name ?? s.unnamed) : s.team_sheet_open_slot;
  return {
    red: rows.filter((r) => r.team === "RED").map(shown),
    yellow: rows.filter((r) => r.team === "YELLOW").map(shown),
  };
}

export function buildTeamSheet(args: {
  redLabel: string;
  yellowLabel: string;
  red: Array<string | null>;
  yellow: Array<string | null>;
}): string {
  const list = (names: Array<string | null>) => names.map((n, i) => `${i + 1}. ${n ?? "?"}`).join("\n");
  return `*${args.redLabel}*\n${list(args.red)}\n\n*${args.yellowLabel}*\n${list(args.yellow)}`;
}

/** Row 128: a swap asked for before the teams exist. An organiser is told
 *  how to make them; a player that the organiser will (T629). */
export function buildSwapDeferredReply(args: { a: string; b: string; lang?: Lang | string | null; organiser?: boolean }): string {
  const s = t(args.lang);
  return (args.organiser ? s.swap_deferred_organiser : s.swap_deferred)({ a: args.a, b: args.b });
}

/** Row 129: two confirmed players swapped sides. */
export function buildTeamSwapReply(args: { a: string; b: string; sheet: string; lang?: Lang | string | null }): string {
  return `${t(args.lang).team_swap_done({ a: args.a, b: args.b })}\n\n${args.sheet}`;
}

/** Row 130: a replacement inherits the dropped player's slot. */
export function buildSlotTransferReply(args: {
  to: string;
  from: string;
  teamLabel: string;
  sheet: string;
  lang?: Lang | string | null;
}): string {
  return `${t(args.lang).slot_transfer_done({ to: args.to, from: args.from, teamLabel: args.teamLabel })}\n\n${args.sheet}`;
}

/**
 * A player swap that was NOT applied, and why (2026-09-17). The
 * refusals are `planSwap`'s in `lib/team-slot-swap.ts`. Every one ends
 * by saying nobody was dropped, because the failure this replaces was a
 * silent drop.
 */
export function buildSwapRefusedReply(args: {
  a: string;
  b: string;
  why: SwapRefusal;
  lang?: Lang | string | null;
  /** Did an organiser ask? Only the no-teams-yet line differs (T629). */
  organiser?: boolean;
}): string {
  const s = t(args.lang);
  const w = args.why;
  const why = (() => {
    switch (w.reason) {
      case "unknown-name":
        return s.swap_refused_unknown({ name: w.name });
      case "ambiguous-name":
        return s.swap_refused_ambiguous({ name: w.name, candidates: w.candidates });
      case "teams-not-generated":
        return args.organiser ? s.swap_refused_teams_not_generated_organiser : s.swap_refused_teams_not_generated;
      case "same-player":
        return s.swap_refused_same_player;
      case "nobody-is-playing":
        return s.swap_refused_nobody_playing;
      case "receiver-not-confirmed":
        return s.swap_refused_not_in_squad({ name: w.name });
      case "both-hold-slots":
        return s.swap_refused_both_hold_slots({ name: w.name });
      case "no-slot-to-move":
        return s.swap_refused_no_slot({ name: w.name });
    }
  })();
  return s.swap_refused({ a: args.a, b: args.b, why });
}

/** Row 131: the colours flipped, the sides unchanged. */
export function buildColourSwapReply(args: { sheet: string; lang?: Lang | string | null }): string {
  return `${t(args.lang).colour_swap_done}\n\n${args.sheet}`;
}

/** Row 62: `inviteRecentPlayers` with no upcoming match. English; the
 *  language-aware form is `recruitNoMatchRefusal(lang)`. */
export const RECRUIT_NO_MATCH_REFUSAL = "There's no upcoming match to invite players to.";
export function recruitNoMatchRefusal(lang?: Lang | string | null): string {
  return t(lang).recruit_no_match;
}

/** Row 61: `inviteRecentPlayers` into a full squad with the bench feature off. */
export function buildRecruitFullSquadRefusal(args: { matchName: string; lang?: Lang | string | null }): string {
  return t(args.lang).recruit_full_squad({ matchName: args.matchName });
}

/** Row 60: `loadRatingProgress` with no completed match to check. English;
 *  `rating-progress.ts` reads the table for the group's language. */
export const RATING_PROGRESS_NO_MATCH_REASON = "There's no recent completed match to check yet.";

/** The balancer's three refusal reasons (`team-generation.ts`), which
 *  `composeBalancerRefusal` wraps as "Can't build teams right now — <reason>." */
export const TEAM_GEN_REASON_NOT_FOUND = "match not found";
export function teamGenReasonNotFound(lang?: Lang | string | null): string {
  return t(lang).team_gen_reason_not_found;
}
export function teamGenReasonStatus(status: string, lang?: Lang | string | null): string {
  return t(lang).team_gen_reason_status({ status });
}
export function teamGenReasonNotEnough(args: { confirmed: number; needed: number; lang?: Lang | string | null }): string {
  return t(args.lang).team_gen_reason_not_enough({ confirmed: args.confirmed, needed: args.needed });
}
