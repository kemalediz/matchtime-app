/**
 * A REPLY IN WORDS TO A POOL OFFER (slice L5a's one line, slice L6's reader,
 * 2026-10-24). Thin I/O around `reply-rules.ts` (which offers, what to do)
 * and `reply-reader.ts` (what the words mean). Plan 5.3.
 *
 *   1. His offers that REACHED him (`sentAt`, the Pi's "sent", review of
 *      #400 M3) in the last day, plus any place he took and still holds,
 *      each only if it went to the number his profile is on. None: null,
 *      no model, the route carries on exactly as before.
 *   2. `replyScope`: a quote of an offer is about it; otherwise the state
 *      prior (one live offer, several, or the newest ended one; a club
 *      member only with one live offer and no club DM since). None: null.
 *   3. The reader, once, against those offers' own words (Haiku 5.5, the
 *      offer's club's daily AI budget).
 *   4. `replyAction`, then the SAME writers as the tap link's page
 *      (`accept.ts`: accept, decline with its 14-day cooldown, give back;
 *      `manage.ts`: stop), so every L5a check holds (the switch and the
 *      club's flag, kickoff, a live game, his profile active,
 *      the per-match lock, one guest place per club).
 *
 * PROOF: the DM itself, from the number the offer was sent to, is his
 * (`proved`). A sender known only by display name, or a LID without his
 * number, changes nothing: he gets the tap link, whose page proves him.
 *
 * HIS TIMES AND FORMATS (2026-11-04, `details-rules.ts`): the short /play
 * form asks only his days, and MatchTime asks the rest on WhatsApp (and,
 * since 2026-12-08, how far he will travel). The
 * same reader reads his answer ("details") against MatchTime's question and
 * his profile; it is saved through the manage page's validator and writer
 * (`details.ts`) and he is told exactly what was saved. Read whenever he
 * is in no club, or, for a club member, only while he answers the question
 * (as the offers' state prior does). Unsure: asked once what he meant.
 *
 * Every line is in his pool language, ends with his manage link (but the
 * stop and switched-off lines, which ARE about it), and is rate-limited by
 * a `SentNotification` key: today's line and the re-ask once per offer,
 * the facts at most `POOL_REPLY_FACTS_PER_OFFER` times, "which" once per
 * set. A repeat past the limit returns null (the route carries on; for
 * someone in no club that is silence).
 */
import { db } from "../db";
import { onboardingUserKey, withOrgAiBudget } from "../ai-budget";
import { poolDetailsReaskText, poolDetailsSavedText } from "./copy";
import { claimDetailsReask, detailsFieldsOf, loadDetailsAsk, saveDetailsFromWords } from "./details";
import { detailsInScope, detailsSummary, hoursPending } from "./details-rules";
import { DEFAULT_POOL_SPORT } from "./sports";
import { appUrl } from "../app-url";
import { GUEST_MEMBER_WHERE, ORDINARY_MEMBER_WHERE } from "../guest-membership";
import { isPoolOffersEnabled } from "./flags";
import { normaliseLang, type Lang } from "../i18n/lang";
import { e164Digits } from "../phone";
import { queuePlatformDm } from "../platform-jobs";
import { sameWhatsAppMessage } from "../quoted-message";
import { acceptOffer, declineOffer, pullOutOfOffer } from "./accept";
import { buildPoolManageLink, buildSignedPoolLink } from "./links";
import { pullOutOfFriendPlace } from "../friend-link/withdraw";
import { bookedStillText } from "../booking-confirm";
import { friendLinkPath } from "../friend-link/token";
import { friendLinkCopy } from "../i18n/friend-link";
import { applyManageAction } from "./manage";
import { OPEN_MATCH_STATUSES } from "./matching-rules";
import { POOL_FURTHER_WAVE, furtherLimitOf } from "./near-miss";
import { loadMatchOfferFacts } from "./offer-facts";
import {
  poolReplyFactsText,
  poolReplyGoneText,
  poolReplyProfileOffText,
  poolReplyReaskText,
  poolReplyStateText,
  poolReplyStoppedText,
  poolReplyTapText,
  poolReplyWhichText,
} from "./offer-copy";
import { poolOfferPath } from "./offer-token";
import { answerDmGames, claimDmReplySlot } from "./dm-games";
import { poolDmCantHelpText } from "./dm-games-copy";
import { DM_GAMES_REF_PREFIX, listedOffersOf } from "./player-request";
import { readPoolReply, type PoolReplyContext, type PoolReplyReading } from "./reply-reader";
import {
  offerReplyState,
  POOL_REPLY_FACTS_PER_OFFER,
  POOL_REPLY_WINDOW_MS,
  replyAction,
  replyScope,
  type OfferReplyState,
  type ReplyAction,
  type ReplyOffer,
  type ReplyScope,
} from "./reply-rules";

type Env = Record<string, string | undefined>;

export type PoolReplyAnswer =
  | "pool-offer-tap-link"
  /** Booked (in or on the bench) and his DM was neither yes nor no: one
   *  "you're in" line, no links (T624). */
  | "pool-reply-booked"
  | "pool-offer-gone"
  | "pool-reply-accept"
  | "pool-reply-decline"
  | "pool-reply-pull-out"
  | "pool-reply-stop"
  | "pool-reply-facts"
  | "pool-reply-reask"
  | "pool-reply-which"
  | "pool-reply-profile-off"
  | "pool-details-saved"
  | "pool-details-reask"
  /** His own DM with no live offer (T606): games near him, a club asked
   *  first, nothing open, what MatchTime can help with, offers switched off. */
  | "pool-dm-games"
  | "pool-dm-asked-club"
  | "pool-dm-nothing"
  | "pool-dm-cant-help"
  | "pool-dm-profile-off"
  | null;

export interface PoolReplyInput {
  userId: string;
  /** His words. Empty: read as "neither" with no model. */
  text?: string | null;
  quotedId?: string | null;
  /** The envelope's phone and alternate phone (the proof it is his number). */
  phone?: string | null;
  senderAltPhone?: string | null;
  waMessageId?: string | null;
  now?: Date;
  /** The pool switch for this request (`poolEnvForApiRequest`). */
  env?: Env;
}

interface LoadedReplyOffer extends ReplyOffer {
  orgId: string;
  matchId: string;
  club: string;
  kickoff: Date;
  text: string;
  /** The platform job that carried it: several games in one DM share one (T606). */
  jobId?: string;
  /** That job's refId (a numbered list names its offers in order). */
  jobRef?: string | null;
}

/**
 * The numbered list of games this reply is about, its offers in the order
 * shown: the one he quoted, or, unquoted, the newest message MatchTime sent
 * him when that was a list. Null: no list.
 */
function listTouched(offers: readonly LoadedReplyOffer[], quotedId: string | null): LoadedReplyOffer[] | null {
  const isList = (o: LoadedReplyOffer | undefined) => !!o?.jobRef?.startsWith(DM_GAMES_REF_PREFIX);
  const quoted = quotedId ? offers.find((o) => o.quoted) : undefined;
  const at = quotedId ? (isList(quoted) ? quoted : undefined) : isList(offers[0]) ? offers[0] : undefined;
  if (!at) return null;
  const list = listedOffersOf(at.jobRef)
    .map((id) => offers.find((o) => o.id === id))
    .filter((o): o is LoadedReplyOffer => !!o);
  return list.length > 1 ? list : null;
}

/** A list's scope for the other rules: its live games, or the first if none is. */
function listScopeOf(list: readonly LoadedReplyOffer[]): ReplyScope {
  const live = list.filter((o) => o.state !== "ended");
  if (live.length > 1) return { kind: "several", offers: live };
  return { kind: "one", offer: live[0] ?? list[0], quoted: false };
}

/** Bare international digits too (`normalisePhone` takes bare digits only for UK numbers). */
const digitsOf = (p: string | null | undefined) => (p ? (e164Digits(p) ?? "") : "");
const LIVE_STATUSES = OPEN_MATCH_STATUSES as readonly string[];
/** Profiles whose own DM is read with no offer: on the list, not mid sign-up. */
const OWN_MESSAGE_STATUSES: readonly string[] = ["active", "paused", "stopped"];

export async function answerPoolOfferReply(args: PoolReplyInput): Promise<PoolReplyAnswer> {
  const now = args.now ?? new Date();
  try {
    const profile = await db.poolProfile.findUnique({
      where: { userId: args.userId },
      select: {
        id: true,
        status: true,
        language: true,
        maxMiles: true,
        user: { select: { phoneNumber: true } },
        availability: { select: { day: true, fromMin: true, toMin: true } },
        sports: { select: { sport: true, otherName: true, formats: true, level: true, levelText: true }, orderBy: { id: "asc" } },
      },
    });
    const his = digitsOf(profile?.user?.phoneNumber);
    if (!profile || !his) return null;
    const quotedId = args.quotedId ?? null;

    const offers = await loadReplyOffers(args.userId, his, quotedId, now);
    const own = await db.membership.findFirst({
      where: { userId: args.userId, leftAt: null, ...ORDINARY_MEMBER_WHERE },
      select: { org: { select: { name: true } } },
    });
    const inAClub = !!own;
    // A booked guest (a live guest membership: a pool offer, a friend link,
    // an organiser's add) keeps his guest club's Q&A (review item 4).
    const bookedGuest = !inAClub && (await db.membership.count({ where: { userId: args.userId, leftAt: null, ...GUEST_MEMBER_WHERE } })) > 0;
    const poolOpen = isPoolOffersEnabled(args.env);
    const proved = [args.phone, args.senderAltPhone].some((p) => digitsOf(p) === his);
    const newestLive = offers.find((o) => o.state !== "ended");
    const clubDmSince = async (at: Date) => (await db.botJob.count({ where: { kind: "dm", phone: his, sentAt: { gt: at } } })) > 0;
    const clubDmSinceOffer = inAClub && !!newestLive && (await clubDmSince(newestLive.sentAt));
    // A numbered list of games (T606) is one message carrying several
    // offers: a reply to it is about the list, and only his number picks.
    const list = listTouched(offers, quotedId);
    const scope: ReplyScope = list ? listScopeOf(list) : replyScope({ offers, inAClub, clubDmSinceOffer });

    // His times and formats (2026-11-04): MatchTime's question, and whether
    // this DM may be his answer (`details-rules.ts` `detailsInScope`).
    const availability = profile.availability ?? [];
    const ask = await loadDetailsAsk(profile.id, his, quotedId, hoursPending(availability));
    const clubDmSinceAsk = inAClub && !!ask && !ask.quoted && (await clubDmSince(ask.sentAt));
    const detailsIn = detailsInScope({ inAClub, profileStatus: profile.status, ask, clubDmSinceAsk, now });
    // Someone in no club on the player list (not mid sign-up) is read even
    // with no offer: his own DM asking for a game, or a question, is
    // answered (T606, 14 Dec 2026). As before, with no model, for: a club
    // member, a booked guest (item 4), the pool switched off (item 5), and
    // a sender not proved to be him (item 7).
    const ownMessage = !inAClub && !bookedGuest && poolOpen && proved && OWN_MESSAGE_STATUSES.includes(profile.status);
    if (scope.kind === "none" && !detailsIn && !ownMessage) return null;
    const inScope = scope.kind === "none" ? [] : scope.kind === "one" ? [scope.offer as LoadedReplyOffer] : (scope.offers as LoadedReplyOffer[]);

    const fields = detailsFieldsOf({ availability, sports: profile.sports ?? [], maxMiles: profile.maxMiles });
    const football = fields.sports.find((s) => s.sport === DEFAULT_POOL_SPORT);
    const reading = await readReply(args.text ?? "", inScope, own?.org.name ?? null, now, {
      userId: args.userId,
      profile: { ...detailsSummary(fields), level: football?.level ?? null },
      ask,
    });
    const canSave = profile.status === "active" || profile.status === "paused";
    const action = replyAction({ scope, reading, inAClub, proved, profileActive: profile.status === "active", details: { inScope: detailsIn, canSave }, list: list ?? undefined, poolOpen, bookedGuest });
    console.log(
      `[pool] ${args.userId}: reply read ${reading.intent} (${reading.confidence.toFixed(2)}) over ${inScope.length} offer(s)${ask ? " and the times question" : ""}: ${action.kind}${proved ? "" : " (not proved)"}`,
    );
    const lang = normaliseLang(profile.language);
    const answer = await act(action, {
      userId: args.userId,
      profileId: profile.id,
      phone: his,
      lang,
      offers,
      now,
      env: args.env,
      waMessageId: args.waMessageId ?? null,
      reading,
    });
    if (answer) await db.poolProfile.updateMany({ where: { userId: args.userId }, data: { lastActiveAt: now } });
    return answer;
  } catch (err) {
    console.error(`[pool] ${args.userId}: reply to an offer not answered:`, err instanceof Error ? err.message : "failed");
    return null;
  }
}

/**
 * Does he hold an offer a plain yes or no may be meant for: one that went
 * to his number and is not over (open, or a place he holds), exactly the
 * offers this reader's own scope counts as live (`replyScope`). For the
 * pool's club invitation reminder (`guest-invite-reply.ts`), which must
 * never take a yes meant for an earlier offer (review of 40faf6e8). No
 * model.
 */
export async function hasLivePoolOffer(userId: string, now: Date = new Date()): Promise<boolean> {
  const profile = await db.poolProfile.findUnique({ where: { userId }, select: { user: { select: { phoneNumber: true } } } });
  const his = digitsOf(profile?.user?.phoneNumber);
  if (!his) return false;
  return (await loadReplyOffers(userId, his, null, now)).some((o) => o.state !== "ended");
}

/** His delivered offers in the window and the places he holds, newest
 *  first, each only if it went to his number. */
async function loadReplyOffers(userId: string, his: string, quotedId: string | null, now: Date): Promise<LoadedReplyOffer[]> {
  const [offers, friends] = await Promise.all([loadOfferRows(userId, his, quotedId, now), loadFriendPlaces(userId, his, quotedId, now)]);
  return [...offers, ...friends].sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
}

/** A friend link's id as a reply "offer" (2026-11-01). */
const FRIEND_PREFIX = "friend:";
const friendLinkOf = (id: string) => (id.startsWith(FRIEND_PREFIX) ? id.slice(FRIEND_PREFIX.length) : null);

/**
 * A MEMBER'S FRIEND'S BOOKED PLACE (friend link, Kemal 2026-11-01), read
 * like an offer he took: the "you're in" DM MatchTime sent him (its exact
 * words, from his number's own platform job) is the offer's text, and the
 * state is "taken" while he holds the place before kick-off. So "can't make
 * it Monday" is the reader's "decline" of a taken place, a pull-out, with
 * the same prompt and the same rules (`reply-rules.ts`).
 */
async function loadFriendPlaces(userId: string, his: string, quotedId: string | null, now: Date): Promise<LoadedReplyOffer[]> {
  const links = await db.friendLink.findMany({
    where: { usedByUserId: userId, outcome: { in: ["in", "bench"] }, match: { date: { gt: now } } },
    select: { id: true, orgId: true, matchId: true, org: { select: { name: true } }, match: { select: { date: true, status: true, isHistorical: true } } },
  });
  if (links.length === 0) return [];
  const [jobs, holds] = await Promise.all([
    db.platformJob.findMany({ where: { purpose: "friend-booked", refId: { in: links.map((l) => `friend-booked:${l.id}`) } }, select: { refId: true, waMessageId: true, text: true, phone: true, sentAt: true, createdAt: true } }),
    db.attendance.findMany({ where: { userId, matchId: { in: links.map((l) => l.matchId) }, status: { in: ["CONFIRMED", "BENCH"] } }, select: { matchId: true } }),
  ]);
  const held = new Set(holds.map((h) => h.matchId));
  const out: LoadedReplyOffer[] = [];
  for (const l of links) {
    const job = jobs.find((j) => j.refId === `friend-booked:${l.id}`);
    if (!job || digitsOf(job.phone) !== his) continue;
    const sentAt = job.sentAt ?? job.createdAt;
    out.push({
      id: `${FRIEND_PREFIX}${l.id}`,
      state: offerReplyState({
        outcome: "accepted",
        askStatus: "open",
        sentAt,
        matchLive: LIVE_STATUSES.includes(l.match.status) && !l.match.isHistorical,
        kickoff: l.match.date,
        holdsPlace: held.has(l.matchId),
        now,
      }),
      sentAt,
      quoted: !!quotedId && sameWhatsAppMessage(quotedId, job.waMessageId),
      orgId: l.orgId,
      matchId: l.matchId,
      club: l.org.name,
      kickoff: l.match.date,
      text: job.text ?? "",
    });
  }
  return out;
}

async function loadOfferRows(userId: string, his: string, quotedId: string | null, now: Date): Promise<LoadedReplyOffer[]> {
  const rows = await db.poolOffer.findMany({
    where: {
      userId,
      sentAt: { not: null, lte: now },
      OR: [
        { sentAt: { gte: new Date(now.getTime() - POOL_REPLY_WINDOW_MS) } },
        { outcome: "accepted", ask: { match: { date: { gt: now } } } },
        // Still open: an offer stays open until kickoff (Kemal, 2026-11-09),
        // so a reply in words reaches it however long ago it went.
        { outcome: null, ask: { status: "open", match: { date: { gt: now } } } },
      ],
    },
    orderBy: { sentAt: "desc" },
    select: {
      id: true,
      orgId: true,
      matchId: true,
      outcome: true,
      sentAt: true,
      platformJobId: true,
      ask: { select: { status: true, org: { select: { name: true } }, match: { select: { date: true, status: true, isHistorical: true } } } },
    },
  });
  if (rows.length === 0) return [];
  const jobIds = rows.map((r) => r.platformJobId).filter((x): x is string => !!x);
  const accepted = rows.filter((r) => r.outcome === "accepted").map((r) => r.matchId);
  const [jobs, holds] = await Promise.all([
    db.platformJob.findMany({ where: { id: { in: jobIds } }, select: { id: true, waMessageId: true, text: true, phone: true, refId: true } }),
    accepted.length
      ? db.attendance.findMany({ where: { userId, matchId: { in: accepted }, status: { in: ["CONFIRMED", "BENCH"] } }, select: { matchId: true } })
      : Promise.resolve([] as Array<{ matchId: string }>),
  ]);
  const jobOf = new Map(jobs.map((j) => [j.id, j]));
  const held = new Set(holds.map((h) => h.matchId));
  const out: LoadedReplyOffer[] = [];
  for (const r of rows) {
    const job = r.platformJobId ? jobOf.get(r.platformJobId) : undefined;
    // Only an offer that went to HIS number can be answered from it.
    if (!job || digitsOf(job.phone) !== his || !r.sentAt) continue;
    const m = r.ask.match;
    const state: OfferReplyState = offerReplyState({
      outcome: r.outcome,
      askStatus: r.ask.status,
      sentAt: r.sentAt,
      matchLive: LIVE_STATUSES.includes(m.status) && !m.isHistorical,
      kickoff: m.date,
      holdsPlace: held.has(r.matchId),
      now,
    });
    out.push({
      id: r.id,
      state,
      sentAt: r.sentAt,
      quoted: !!quotedId && sameWhatsAppMessage(quotedId, job.waMessageId),
      orgId: r.orgId,
      matchId: r.matchId,
      club: r.ask.org.name,
      kickoff: m.date,
      text: job.text ?? "",
      jobId: job.id,
      jobRef: job.refId ?? null,
    });
  }
  return out;
}

async function readReply(
  text: string,
  offers: LoadedReplyOffer[],
  ownClub: string | null,
  now: Date,
  d: { userId: string; profile: PoolReplyContext["profile"]; ask: { sentAt: Date; text: string; quoted: boolean } | null },
): Promise<PoolReplyReading> {
  // Several games in one DM (T606) are one message to read: its words once.
  const messages: LoadedReplyOffer[][] = [];
  for (const o of offers) {
    const same = o.jobId ? messages.find((m) => m[0].jobId === o.jobId) : undefined;
    if (same) same.push(o);
    else messages.push([o]);
  }
  const quotedIndex = messages.findIndex((m) => m.some((o) => o.quoted));
  const ctx: PoolReplyContext = {
    now,
    ownClub,
    quotedIndex: quotedIndex >= 0 ? quotedIndex : null,
    offers: messages.map((m) => ({ state: m.find((o) => o.state !== "ended")?.state ?? m[0].state, sentAt: m[0].sentAt, text: m[0].text })),
    profile: d.profile,
    detailsAsk: d.ask ? { sentAt: d.ask.sentAt, text: d.ask.text } : null,
    quotedAsk: !!d.ask?.quoted,
  };
  // An offer's club pays for a reply about its offer; his own words about
  // his times are his (the pre-club allowance, as an organiser's setup is).
  const budgetKey = offers[0]?.orgId ?? onboardingUserKey(d.userId);
  return withOrgAiBudget(budgetKey, () => readPoolReply(text, ctx)).catch(() => ({
    intent: "neither" as const,
    confidence: 0,
    reasoning: "budget",
    pick: 0,
    details: { hours: [], notDays: [], formats: [], anyFormat: false, level: null, maxMiles: null },
  }));
}

/** Claim a rate-limit key; false when it was claimed already. */
async function once(key: string): Promise<boolean> {
  try {
    await db.sentNotification.create({ data: { key, kind: "pool-reply" } });
    return true;
  } catch {
    return false;
  }
}

interface ActCtx {
  userId: string;
  profileId: string;
  /** What the reader said (his times and formats for "details"). */
  reading: PoolReplyReading;
  phone: string;
  lang: Lang;
  offers: LoadedReplyOffer[];
  now: Date;
  env?: Env;
  waMessageId: string | null;
}

async function act(action: ReplyAction, c: ActCtx): Promise<PoolReplyAnswer> {
  if (action.kind === "carry-on") return null;
  const friend = "offerId" in action ? friendLinkOf(action.offerId) : null;
  if (friend) return actOnFriendPlace(action, friend, c);
  const offerOf = (id: string) => c.offers.find((o) => o.id === id)!;
  const tapLink = (id: string) => appUrl(friendLinkOf(id) ? friendLinkPath(friendLinkOf(id)!) : poolOfferPath(id));
  const send = async (text: string, refId: string | null) => {
    await queuePlatformDm({ phone: c.phone, text, purpose: "pool-reply", refId });
  };
  const manage = () => buildPoolManageLink(c.userId);

  switch (action.kind) {
    case "fallback": {
      // Today's (L5a) line: "tap the link" while live, "gone" once ended.
      const o = offerOf(action.offerId);
      if (bookedNeither(o, c)) return answerBooked(o, c);
      const kind = o.state === "ended" ? "pool-offer-gone" : "pool-offer-tap-link";
      if (!(await once(`pool-reply:${o.id}:${kind}`))) return null;
      await send(kind === "pool-offer-gone" ? poolReplyGoneText(c.lang, { club: o.club, manageLink: await manage() }) : poolReplyTapText(c.lang, { tapLink: tapLink(o.id), manageLink: await manage() }), o.id);
      return kind;
    }
    case "accept": {
      const state = await acceptOffer(action.offerId, c.now, c.env, "words");
      // In or on the bench: the match details DM (queued by acceptOffer) says it.
      if (state !== "in" && state !== "bench") await send(poolReplyStateText(c.lang, state, await manage()), action.offerId);
      return "pool-reply-accept";
    }
    case "decline": {
      const state = await declineOffer(action.offerId, c.now, "words");
      if (state !== "in" && state !== "bench") await send(poolReplyStateText(c.lang, state, await manage()), action.offerId);
      return "pool-reply-decline";
    }
    case "pull-out": {
      const state = await pullOutOfOffer(action.offerId, c.now);
      if (state !== "in" && state !== "bench") await send(poolReplyStateText(c.lang, state, await manage()), action.offerId);
      return "pool-reply-pull-out";
    }
    case "stop": {
      const r = await applyManageAction(c.userId, "stop", { now: c.now, via: { channel: "whatsapp", waMessageId: c.waMessageId ?? `dm:${c.now.getTime()}` } });
      // Already stopped: nothing more to say.
      if (r.ok) await send(poolReplyStoppedText(c.lang, await manage()), null);
      console.log(`[pool] ${c.userId}: stop by words: ${r.ok ? "stopped" : r.reason}`);
      return "pool-reply-stop";
    }
    case "facts": {
      const o = offerOf(action.offerId);
      if (o.state === "ended") return null;
      let slot = 0;
      for (let i = 1; i <= POOL_REPLY_FACTS_PER_OFFER && !slot; i++) if (await once(`pool-reply:${o.id}:facts:${i}`)) slot = i;
      if (!slot) return null;
      const [facts, row] = await Promise.all([
        loadMatchOfferFacts(o.matchId, c.now),
        db.poolOffer.findUnique({ where: { id: o.id }, select: { distanceMiles: true, wave: true, ask: { select: { places: true } } } }),
      ]);
      if (!facts || !row) return null;
      // A further offer still beyond his own limit says so (review 6).
      const maxMiles = row.wave === POOL_FURTHER_WAVE ? (await db.poolProfile.findUnique({ where: { userId: c.userId }, select: { maxMiles: true } }))?.maxMiles : null;
      const limitMiles = furtherLimitOf({ wave: row.wave, distanceMiles: row.distanceMiles, maxMiles });
      await send(
        poolReplyFactsText(c.lang, { ...facts, places: row.ask.places, distanceMiles: row.distanceMiles, limitMiles }, { state: o.state, tapLink: tapLink(o.id), manageLink: await manage() }),
        o.id,
      );
      return "pool-reply-facts";
    }
    case "reask": {
      const o = offerOf(action.offerId);
      // Asked once already: today's one line, then nothing.
      if (!(await once(`pool-reply:${o.id}:reask`))) return act({ kind: "fallback", offerId: o.id }, c);
      await send(poolReplyReaskText(c.lang, { tapLink: tapLink(o.id), manageLink: await manage() }), o.id);
      return "pool-reply-reask";
    }
    case "which": {
      const ids = [...action.offerIds].sort();
      if (!(await once(`pool-reply:which:${ids.join(",")}`))) return null;
      const list = action.offerIds.map((id) => offerOf(id)).map((o) => ({ club: o.club, kickoff: o.kickoff, tapLink: tapLink(o.id) }));
      await send(poolReplyWhichText(c.lang, { offers: list, manageLink: await manage() }), null);
      return "pool-reply-which";
    }
    case "profile-off": {
      if (!(await once(`pool-reply:${action.offerId}:profile-off`))) return null;
      await send(poolReplyProfileOffText(c.lang, await manage()), action.offerId);
      return "pool-reply-profile-off";
    }
    case "details": {
      // His times and formats: through the manage page's validator and
      // writer; he is told exactly what is saved, or nothing at all.
      const saved = await saveDetailsFromWords(c.userId, c.reading.details, c.now);
      if (!saved) return null;
      await send(poolDetailsSavedText(c.lang, saved, await manage()), null);
      return "pool-details-saved";
    }
    case "details-reask": {
      if (!(await claimDetailsReask(c.profileId))) return null;
      await send(poolDetailsReaskText(c.lang, await manage()), null);
      return "pool-details-reask";
    }
    case "games":
      // The games near him, a club asked first, or nothing open (`dm-games.ts`).
      return answerDmGames({ userId: c.userId, phone: c.phone, lang: c.lang, now: c.now, env: c.env });
    case "cant-help": {
      if (!(await claimDmReplySlot("cant-help", c.userId, c.now))) return null;
      await send(poolDmCantHelpText(c.lang, await manage()), null);
      return "pool-dm-cant-help";
    }
    case "dm-profile-off": {
      if (!(await claimDmReplySlot("profile-off", c.userId, c.now))) return null;
      await send(poolReplyProfileOffText(c.lang, await manage()), null);
      return "pool-dm-profile-off";
    }
  }
}

/**
 * His words about a friend link's booked place (2026-11-01): a "decline" of
 * the taken place gives it back (`friend-link/withdraw.ts`, which tells the
 * group and DMs him); anything else he could do with an offer gets one
 * line pointing to his link's page, once.
 */
async function actOnFriendPlace(action: ReplyAction, linkId: string, c: ActCtx): Promise<PoolReplyAnswer> {
  if (action.kind === "pull-out" || action.kind === "decline") {
    await pullOutOfFriendPlace({ linkId, userId: c.userId, now: c.now, via: "dm" });
    return "pool-reply-pull-out";
  }
  const place = c.offers.find((o) => o.id === `${FRIEND_PREFIX}${linkId}`);
  if (action.kind === "fallback" && place && bookedNeither(place, c)) return answerBooked(place, c);
  if (!(await once(`pool-reply:friend:${linkId}:tap`))) return null;
  const link = await buildSignedPoolLink(c.userId, friendLinkPath(linkId));
  await queuePlatformDm({ phone: c.phone, text: [friendLinkCopy(c.lang).reply_tap({ link }), friendLinkCopy(c.lang).footer({ link: await buildPoolManageLink(c.userId) })].join("\n\n"), purpose: "pool-reply", refId: `friend:${linkId}` });
  return "pool-offer-tap-link";
}

/**
 * BOOKED, AND HIS DM IS NEITHER YES NOR NO (Kemal, 15 Dec 2026, T624): he
 * holds the place (a pool offer he took, or a friend link's place), so the
 * fallback is one reassuring line with the club, day and time, and no
 * give-back or settings link. Erhan pasted his own confirmation back and
 * got a second give-back message. Only a "neither" reading: a "can't make
 * it" from a number not proved his still gets the link (its page proves
 * him), and an open or ended offer keeps today's line.
 */
function bookedNeither(o: LoadedReplyOffer, c: ActCtx): boolean {
  return o.state === "taken" && c.reading.intent === "neither";
}

async function answerBooked(o: LoadedReplyOffer, c: ActCtx): Promise<PoolReplyAnswer> {
  const held = await db.attendance.findMany({ where: { userId: c.userId, matchId: o.matchId, status: { in: ["CONFIRMED", "BENCH"] } }, select: { status: true } });
  if (held.length === 0) return null;
  if (!(await once(`pool-reply:${o.id}:booked`))) return null;
  const bench = held.every((h) => h.status === "BENCH");
  await queuePlatformDm({ phone: c.phone, text: bookedStillText(c.lang, { club: o.club, kickoff: o.kickoff, bench }), purpose: "pool-reply", refId: o.id });
  return "pool-reply-booked";
}
