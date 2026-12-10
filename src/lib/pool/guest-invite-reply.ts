/**
 * THE GROUP INVITE QUESTION, ANSWERED IN WORDS (Kemal, 8 Dec 2026: "typed
 * yes should be allowed"). Thin I/O around `guest-group-invite-rules.ts`
 * (`inviteQuestionAnswered`: which question a DM may answer) and
 * `invite-reply-reader.ts` (what his words mean).
 *
 * Two people are asked by DM and may now just reply:
 *   the guest      the morning-after question (`guest-group-invite.ts`,
 *                  purpose `club-invite-ask` on the platform queue). His
 *                  yes is `answerAsPlayer` "join", exactly as his Join tap
 *                  on My invitations: HIS yes only. The organisers are then
 *                  asked as before and must still agree; the link goes only
 *                  through the existing compare-and-set (`invitationStep`).
 *                  His no is "No thanks"; his "not now" (Kemal, 8 Dec
 *                  2026) is the page's Not now: closed like a no, asked
 *                  again after his next game with the club.
 *   an organiser   of a club with no admin group (or one MatchTime cannot
 *                  post in), asked by DM (`tellClubGuestWantsJoin`, each DM
 *                  copy tagged `guest-join:<invitation>`). His yes is the
 *                  card's own "Send the invite link" through the admin
 *                  group's YES path (`answerJoinRequestInHq`, `answerAsClub`
 *                  as him, re-checked as an owner or admin now); his no is
 *                  the card's "Not now" (`answerAsClub` "no"). The guest is
 *                  never told a no.
 * No new path can send a link: every write is one of those functions.
 *
 *   the pool's    the pool's own after-game question (10 Dec 2026: Liam
 *   player        typed "Yes" to Sutton FC's after-game question and its
 *                 reminder, and nothing happened): origin `after-game`,
 *                 asked by `club-invite-ask` and reminded daily by
 *                 `club-invite-reminder` (T562). Not an organiser's Invite
 *                 to club (review of 40faf6e8): its yes sends the link at
 *                 once, which the reader's prompt does not allow for. Read
 *                 like the guest's, as the same "guest" side: his yes is
 *                 `answerAsPlayer` "join", his no "no", exactly his Join or
 *                 No thanks tap on My invitations, on the pool's switch as
 *                 the request resolved it (`poolEnv`, as the page does).
 *                 Those questions have no Not now, so a "not now" there
 *                 changes nothing (`typedPlayerAnswer`). Read whatever
 *                 GUEST_GROUP_INVITE_ENABLED says: the page takes the
 *                 answer whatever the switches, and the DM says "answer
 *                 here". Answering takes back a queued reminder (`step`).
 *                 The reminder comes daily, so it is often MatchTime's
 *                 newest DM while an EARLIER offer still waits for his yes
 *                 (review of 40faf6e8): with a live pool offer
 *                 (`hasLivePoolOffer`, the offer reader's own scope) or an
 *                 open bench offer for him (`benchOfferOpen`, the bench
 *                 step's own claimant), a plain DM is left to those, and
 *                 only a swipe-reply to the question answers it.
 *
 * TAKING BACK A "NOT NOW" (Kemal, 8 Dec 2026). For 24 hours after a guest's
 * "not now" (`laterTakeBackOpen`) the question and MatchTime's reply to it
 * stay one conversation he may answer, read by the same reader with his
 * earlier answer shown: always by a swipe-reply to either message; by a
 * plain DM only when nothing but that reply went to him since the question
 * and no other invite question is open (`plainCandidates`). "Actually no" is a firm no (`takeBackLater` "no":
 * the not now marker removed, never asked again; he is told so in one
 * line). "Actually yes" is his yes (`takeBackLater` "join": reopened with
 * his yes in one transaction, the state machine's own step, so the
 * organisers are asked and must still agree). "Ok", thanks, or a second
 * "not now" change nothing.
 *
 * WHEN A DM IS READ AT ALL. A guest's or an organiser's question only with
 * GUEST_GROUP_INVITE_ENABLED on (the pool's own questions always); only
 * for an open question that went to the number this DM came from (the DM
 * itself proves it is his, as `pool/reply.ts` does); and only when it is
 * the message he answers: the one he swipe-replied to, else MatchTime's
 * newest DM to him across every queue (a club BotJob, a platform job, a
 * scheduled DM). So an OUT for a game, an answer to a bench offer or a
 * pool offer, or anything sent after the question is never taken for an
 * answer here. A reading that is not a clear yes or no (below the floor,
 * "neither") changes nothing and the DM carries on to the other handlers.
 * One delivery is read once (`SentNotification` key).
 *
 * Never throws: a failure is logged and the DM carries on as before.
 */
import { db } from "../db";
import { appUrl } from "../app-url";
import { withOrgAiBudget } from "../ai-budget";
import { REPLY_PRIORITY } from "../dm-reply-priority";
import { isGuestGroupInviteEnabled } from "../guest-group-invite-flag";
import { ORDINARY_MEMBER_WHERE } from "../guest-membership";
import { guestGroupInviteCopy } from "../i18n/guest-group-invite";
import { e164Digits } from "../phone";
import { queuePlatformDm } from "../platform-jobs";
import { answerJoinRequestInHq } from "../pool-ask-words";
import { sameWhatsAppMessage } from "../quoted-message";
import { answerAsClub, answerAsPlayer, invitationsAwaitingClub, takeBackLater } from "./club-invitation";
import { guestLanguageFor } from "./guest-group-invite-notify";
import {
  GUEST_INVITE_ORIGIN,
  GUEST_INVITE_REPLY_WINDOW_DAYS,
  TYPED_QUESTION_PURPOSES,
  isGuestInviteOrigin,
  typedAnswerLine,
  typedPlayerAnswer,
  typedReplyOrigins,
  GUEST_INVITE_TAKE_BACK_HOURS,
  GUEST_JOIN_ABOUT_PREFIX,
  guestInviteLaterKey,
  inviteQuestionAnswered,
  laterTakeBackOpen,
  parseGuestJoinAboutKey,
} from "./guest-group-invite-rules";
import { inviteQuestionForModel, readInviteReply } from "./invite-reply-reader";
import { buildPoolInvitationsLink } from "./links";
import { hasLivePoolOffer } from "./reply";

type Env = Record<string, string | undefined>;

export type GuestInviteReplyHandled =
  | "guest-invite-yes"
  | "guest-invite-no"
  | "guest-invite-firm-no"
  | "guest-invite-later"
  | "guest-invite-which"
  | "guest-invite-duplicate"
  | "guest-invite-club-yes"
  | "guest-invite-club-no";

export interface GuestInviteReplyResult {
  handled: GuestInviteReplyHandled;
  invitationId: string;
  /** What the state machine said (`PlayerAnswerResult`, the HQ outcome). */
  outcome: string;
}

export interface GuestInviteReplyInput {
  userId: string;
  text: string;
  waMessageId: string;
  /** The envelope's phone and alternate phone. */
  phones: Array<string | null | undefined>;
  /** What his DM swipe-replies to: the WhatsApp id and text the Pi sent,
   *  and the club BotJob it resolved to (`logDmQuote`). Null: a plain DM. */
  quote: { id: string | null; text: string | null; botJobId: string | null } | null;
  now?: Date;
  env?: Env;
  /** The pool's switch as this request resolves it (`poolEnvForApiRequest`),
   *  for a yes to one of the pool's own questions: the env My invitations
   *  answers on. Absent: `env`. */
  poolEnv?: () => Promise<Env>;
  /** The bench step found an open bench offer that is his (its claimant). */
  benchOfferOpen?: boolean;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const sameText = (a: string | null | undefined, b: string | null | undefined) => !!a?.trim() && !!b?.trim() && a.trim() === b.trim();

/**
 * One question out to him, as the rules see it, with what acting needs.
 * `jobIds`: the DMs that make up this conversation (never "another DM").
 * A guest's `earlier`: he answered "not now" within the take-back window
 * (Kemal, 8 Dec 2026); the conversation then also holds MatchTime's reply
 * to it, and is still dated by the question (`sentAt`), so anything else
 * sent since the question wins a plain DM.
 */
type Ask =
  | {
      key: string;
      sentAt: Date;
      quoted: boolean;
      role: "guest";
      invitationId: string;
      /** The invitation's origin: the guest's question or one of the pool's. */
      origin: string;
      orgId: string;
      club: string;
      text: string | null;
      askedAt: Date;
      jobIds: string[];
      phone: string;
      earlier?: { answer: "later"; at: Date; reply: string | null };
    }
  | { key: string; sentAt: Date; quoted: boolean; role: "organiser"; invitationId: string; orgId: string; text: string | null; jobIds: string[]; phone: string };

const markerKey = (waMessageId: string) => `guest-invite-reply:${waMessageId}`;

/** The questions out to him and the one this DM answers, or null. Shared
 *  by the reply itself and the bench-offer guard (`dmAnswersInviteQuestion`). */
async function findAnswered(
  input: { userId: string; quote: GuestInviteReplyInput["quote"]; benchOfferOpen?: boolean },
  phones: string[],
  now: Date,
  guestOn: boolean,
): Promise<{ asks: Ask[]; ask: Ask; quoted: boolean } | null> {
  const since = new Date(now.getTime() - GUEST_INVITE_REPLY_WINDOW_DAYS * DAY_MS);
  // The organisers' DM copies are the guest flow's own question.
  const all = [...(await guestAsks(input, phones, since, now, guestOn)), ...(guestOn ? await organiserAsks(input, phones, since) : [])];
  if (all.length === 0) return null;
  // Every invite DM in play is set aside as "another DM", the take-back
  // conversations' too, so one club's not now never hides another's question.
  const newestOtherDmAt = await newestOtherDm(input.userId, phones, all);
  const quotedSomething = !!(input.quote && (input.quote.id || input.quote.text || input.quote.botJobId));
  const asks = quotedSomething ? all : await plainCandidates(all);
  const pick = inviteQuestionAnswered({ asks, quotedSomething, newestOtherDmAt, now });
  const ask = pick ? asks.find((a) => a.key === pick.key) : undefined;
  if (!pick || !ask) return null;
  // The pool's daily reminder never takes a plain yes or no meant for an
  // earlier offer still waiting for him; a swipe-reply to it always answers.
  if (ask.role === "guest" && !isGuestInviteOrigin(ask.origin) && !pick.quoted && (input.benchOfferOpen || (await hasLivePoolOffer(input.userId, now)))) return null;
  return { asks, ask, quoted: pick.quoted };
}

const isTakeBack = (a: Ask) => a.role === "guest" && !!a.earlier;

/**
 * What a PLAIN DM may answer (review of 7bc53631, 3). A take-back never
 * competes with a question still open: with one genuinely open (a guest
 * question with his answer still to give, or an organiser's still waiting
 * for the club), the take-backs are set aside and the DM goes to it. With
 * none open, it may take back his not now only when there is exactly one;
 * with two, nothing (a plain "actually yes" cannot say which club, and a
 * take-back never asks "which one?"). A swipe-reply skips this: it names
 * its message.
 */
async function plainCandidates(all: Ask[]): Promise<Ask[]> {
  const takeBacks = all.filter(isTakeBack);
  if (takeBacks.length === 0) return all;
  const others = all.filter((a) => !isTakeBack(a));
  if (others.length > 0 && (others.some((a) => a.role === "guest") || (await waitingIds(others)).size > 0)) return others;
  return takeBacks.length === 1 ? takeBacks : [];
}

/** The organiser questions among `asks` still waiting for the club. */
async function waitingIds(asks: Ask[]): Promise<Set<string>> {
  const ids = [...new Set(asks.filter((a) => a.role === "organiser").map((a) => a.invitationId))];
  if (ids.length === 0) return new Set();
  const rows = await db.clubInvitation.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, origin: true, playerYesAt: true, clubYesAt: true } });
  return new Set(rows.filter(waitingForClub).map((r) => r.id));
}

const phonesOf = (raw: Array<string | null | undefined>) => [...new Set(raw.map((p) => (p ? e164Digits(p) : null)).filter((p): p is string => !!p))];

/**
 * Is this DM an answer to a group invite question (the quoted one, or the
 * newest DM MatchTime sent him)? For the steps that run BEFORE this one and
 * read a bare yes or no without knowing which message it answers (the
 * bench offer): they stand aside when it is. A guest's or organiser's
 * question only with the guest flag on; False on any failure. No model.
 */
export async function dmAnswersInviteQuestion(input: {
  userId: string;
  phones: Array<string | null | undefined>;
  quote: GuestInviteReplyInput["quote"];
  now?: Date;
  env?: Env;
  /** The caller is the bench step and he is its claimant: an open bench offer is his. */
  benchOfferOpen?: boolean;
}): Promise<boolean> {
  try {
    const phones = phonesOf(input.phones);
    if (phones.length === 0) return false;
    return (await findAnswered(input, phones, input.now ?? new Date(), isGuestGroupInviteEnabled(input.env ?? process.env))) !== null;
  } catch (err) {
    console.error(`[guest-invite-reply] ${input.userId}: invite check failed:`, err instanceof Error ? err.message : "failed");
    return false;
  }
}

export async function answerGuestInviteReply(input: GuestInviteReplyInput): Promise<GuestInviteReplyResult | null> {
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;
  const marker = markerKey(input.waMessageId);
  // Taken back when the DM goes on to the other handlers, so a re-delivery
  // goes on the same way; kept when it was handled here.
  const release = () => db.sentNotification.deleteMany({ where: { key: marker } }).catch(() => undefined);
  // Only ever release a marker this call wrote (a re-delivery's is not ours).
  let claimed = false;
  try {
    const phones = phonesOf(input.phones);
    if (phones.length === 0) return null;

    const found = await findAnswered(input, phones, now, isGuestGroupInviteEnabled(env));
    if (!found) return null;
    const { asks, ask, quoted } = found;

    // An organiser answers only while he is one, and only a question still
    // waiting for the club (his yes given, theirs not, open).
    let club: { name: string; language: string | null } | null = null;
    let guestUserId: string | null = null;
    if (ask.role === "organiser") {
      const row = await db.clubInvitation.findUnique({
        where: { id: ask.invitationId },
        select: { orgId: true, userId: true, status: true, origin: true, playerYesAt: true, clubYesAt: true },
      });
      if (!row || row.orgId !== ask.orgId || !waitingForClub(row)) return null;
      const organiser = await db.membership.findFirst({
        where: { userId: input.userId, orgId: ask.orgId, leftAt: null, role: { in: ["OWNER", "ADMIN"] }, ...ORDINARY_MEMBER_WHERE },
        select: { role: true },
      });
      if (!organiser) return null;
      club = await db.organisation.findUnique({ where: { id: ask.orgId }, select: { name: true, language: true } });
      if (!club) return null;
      guestUserId = row.userId;
    }

    // One delivery, read once: a re-delivery of a DM handled here is
    // answered "duplicate", never passed on to the Q&A.
    try {
      await db.sentNotification.create({ data: { key: marker, kind: "guest-invite-reply" } });
      claimed = true;
    } catch {
      return { handled: "guest-invite-duplicate", invitationId: ask.invitationId, outcome: "duplicate" };
    }

    const clubName = ask.role === "guest" ? ask.club : club!.name;
    const reading = await withOrgAiBudget(ask.orgId, () =>
      readInviteReply(input.text, {
        now,
        role: ask.role,
        club: clubName,
        question: inviteQuestionForModel(ask.role, clubName, ask.role === "guest" ? ask.text : null),
        askedAt: ask.role === "guest" ? ask.askedAt : ask.sentAt,
        quoted,
        ...(ask.role === "guest" && ask.earlier ? { earlier: ask.earlier } : {}),
      }),
    );
    console.log(`[guest-invite-reply] ${input.userId}: ${ask.role} reply to invitation ${ask.invitationId} read ${reading.answer} (${reading.confidence.toFixed(2)})`);
    // "neither", or a "not now" to one of the pool's questions (they have
    // no Not now, `typedPlayerAnswer`): nothing changes, the DM carries on.
    if (reading.answer === "neither" || (ask.role === "guest" && !typedPlayerAnswer(ask.origin, reading.answer))) {
      await release();
      return null;
    }

    // BOTH-AGREE (review of 4a579542, 1): with more than one question of his
    // waiting and a plain DM, "yes" cannot say which guest (or club) it is
    // for, and the model never sees a name. Nothing is answered; he is asked
    // to swipe-reply to the right message or use the card or his page.
    if (!quoted && (await waitingCount(ask.role, asks)) > 1) {
      if (ask.role === "guest") {
        const lang = await guestLanguageFor(input.userId, ask.orgId);
        await queuePlatformDm({ phone: ask.phone, purpose: "club-invite-reply", refId: ask.invitationId, text: guestGroupInviteCopy(lang).reply_which_guest({ link: await buildPoolInvitationsLink(input.userId) }) });
      } else {
        await replyToOrganiser(ask.orgId, ask.phone, guestGroupInviteCopy(club!.language).reply_which_club({ link: appUrl(GUEST_HISTORY_PATH) }));
      }
      return { handled: "guest-invite-which", invitationId: ask.invitationId, outcome: "which" };
    }

    const done =
      ask.role === "guest"
        ? await actAsGuest(ask, reading.answer, input.userId, now, env, input.poolEnv)
        : await actAsOrganiser(ask, reading.answer, { userId: input.userId, guestUserId: guestUserId!, language: club!.language, now, env });
    if (!done) await release();
    return done;
  } catch (err) {
    console.error(`[guest-invite-reply] ${input.userId}: reply not read:`, err instanceof Error ? err.message : "failed");
    // Released on any failure after it was written (review of 9e66d549),
    // so a re-delivery is read again rather than answered "duplicate". A
    // failed transaction left nothing behind and the re-delivery answers
    // afresh. If the answer was already committed and a later step failed
    // (his reply line not queued), the re-delivery finds nothing open to
    // answer and carries on to the other handlers; he misses that one line.
    if (claimed) await release();
    return null;
  }
}

/** The guest card on the Guests page (`club-invitation.ts` GUEST_HISTORY_PATH). */
const GUEST_HISTORY_PATH = "/admin/guests?tab=history";

function waitingForClub(row: { status: string; origin: string; playerYesAt: Date | null; clubYesAt: Date | null }): boolean {
  return row.status === "open" && row.origin === GUEST_INVITE_ORIGIN && !!row.playerYesAt && !row.clubYesAt;
}

/** How many of his questions of this kind are still waiting for him, one
 *  per invitation (its question and its reminders are one). A take-back is
 *  never counted: it never asks "which one?" (a plain DM only reaches one
 *  when nothing else is open, `plainCandidates`). */
async function waitingCount(role: Ask["role"], asks: Ask[]): Promise<number> {
  const mine = asks.filter((a) => a.role === role && !isTakeBack(a));
  // His guest questions here are open with his answer still to give.
  if (role === "guest") return new Set(mine.map((a) => a.invitationId)).size;
  if (mine.length < 2) return mine.length;
  const rows = await db.clubInvitation.findMany({
    where: { id: { in: [...new Set(mine.map((a) => a.invitationId))] } },
    select: { id: true, status: true, origin: true, playerYesAt: true, clubYesAt: true },
  });
  return rows.filter(waitingForClub).length;
}

function replyToOrganiser(orgId: string, phone: string, text: string) {
  return db.botJob.create({ data: { orgId, kind: "dm", phone, text, ...REPLY_PRIORITY } });
}

/** His open questions (his own yes not given yet; the guest's, and the
 *  pool's own `typedReplyOrigins`) whose DM, the question or a reminder,
 *  reached this number in the window, one entry per DM; and, with the guest
 *  flow on, each "not now" of his he may still take back
 *  (`laterTakeBackOpen`: within 24 hours, the marker still there), as one
 *  conversation: the question and MatchTime's reply to his "not now". */
async function guestAsks(input: { userId: string; quote: GuestInviteReplyInput["quote"] }, phones: string[], since: Date, now: Date, guestOn: boolean): Promise<Ask[]> {
  const takeBackFrom = new Date(now.getTime() - GUEST_INVITE_TAKE_BACK_HOURS * HOUR_MS);
  const origins = typedReplyOrigins(guestOn);
  const found = await db.clubInvitation.findMany({
    where: {
      userId: input.userId,
      OR: [
        { origin: { in: [...origins] }, status: "open", playerYesAt: null },
        ...(guestOn ? [{ origin: GUEST_INVITE_ORIGIN, status: "declined", declinedBy: "player", closedAt: { gte: takeBackFrom } }] : []),
      ],
    },
    select: { id: true, orgId: true, origin: true, status: true, declinedBy: true, closedAt: true, org: { select: { name: true } } },
  });
  // As the query asked: an open question of a readable origin, or a guest's not now.
  const invs = found.filter((i) => (i.status === "declined" ? guestOn && isGuestInviteOrigin(i.origin) : origins.includes(i.origin)));
  if (invs.length === 0) return [];
  const declined = invs.filter((i) => i.status === "declined");
  const marked = new Set(
    declined.length
      ? (await db.sentNotification.findMany({ where: { key: { in: declined.map((i) => guestInviteLaterKey(i.id)) } }, select: { key: true } })).map((r) => r.key)
      : [],
  );
  const takeBack = (i: (typeof invs)[number]) =>
    i.status === "declined" &&
    laterTakeBackOpen({ status: i.status, declinedBy: i.declinedBy ?? null, origin: GUEST_INVITE_ORIGIN, closedAt: i.closedAt ?? null, later: marked.has(guestInviteLaterKey(i.id)) }, now);
  const live = invs.filter((i) => i.status !== "declined" || takeBack(i));
  if (live.length === 0) return [];
  const jobs = await db.platformJob.findMany({
    where: { kind: "dm", purpose: { in: [...TYPED_QUESTION_PURPOSES, "club-invite-reply"] }, refId: { in: live.map((i) => i.id) }, phone: { in: phones }, sentAt: { not: null, gte: since } },
    select: { id: true, refId: true, purpose: true, sentAt: true, waMessageId: true, text: true, phone: true },
  });
  const quotes = (j: { waMessageId: string | null; text: string | null }) =>
    !!input.quote && ((!!input.quote.id && sameWhatsAppMessage(input.quote.id, j.waMessageId)) || sameText(input.quote.text, j.text));
  const out: Ask[] = [];
  for (const i of live) {
    const mine = jobs.filter((j): j is typeof j & { sentAt: Date; phone: string } => j.refId === i.id && !!j.sentAt && !!j.phone);
    const questions = mine.filter((j) => j.purpose !== "club-invite-reply");
    if (i.status !== "declined") {
      for (const j of questions) {
        // One entry per DM (the question, each reminder), each its own key.
        out.push({ key: `guest:${i.id}:${j.id}`, sentAt: j.sentAt, quoted: quotes(j), role: "guest", invitationId: i.id, origin: i.origin, orgId: i.orgId, club: i.org.name, text: j.text, askedAt: j.sentAt, jobIds: [j.id], phone: j.phone });
      }
      continue;
    }
    // A "not now" he may take back: the question proves it reached this
    // number; the conversation is the question and MatchTime's replies.
    const question = [...questions].sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())[0];
    if (!question || !i.closedAt) continue;
    const closedAt = i.closedAt;
    // MatchTime's own reply to his not now: the only DM after the question
    // that is part of it. Anything else sent since the question (a bench
    // offer, a pool offer, a follow-up) keeps a plain yes or no for itself
    // (review of 7bc53631, 1): the conversation is dated by the question.
    const replies = mine.filter((j) => j.purpose === "club-invite-reply" && j.sentAt.getTime() >= closedAt.getTime()).sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
    const convo = [question, ...replies];
    out.push({
      key: `guest-later:${i.id}`,
      sentAt: question.sentAt,
      quoted: convo.some(quotes),
      role: "guest",
      invitationId: i.id,
      origin: i.origin,
      orgId: i.orgId,
      club: i.org.name,
      text: question.text,
      askedAt: question.sentAt,
      jobIds: convo.map((j) => j.id),
      phone: question.phone,
      earlier: { answer: "later", at: closedAt, reply: replies[0]?.text ?? null },
    });
  }
  return out;
}

/** The organisers' "wants to join" DM copies that reached this number in
 *  the window, newest per invitation. Read only for someone who is an
 *  owner or admin of a club (review of 4a579542, 3: the BotJob read is by
 *  phone, which has no index, so it is never run for every DM). */
async function organiserAsks(input: { userId: string; quote: GuestInviteReplyInput["quote"] }, phones: string[], since: Date): Promise<Ask[]> {
  const organiser = await db.membership.findFirst({
    where: { userId: input.userId, leftAt: null, role: { in: ["OWNER", "ADMIN"] }, ...ORDINARY_MEMBER_WHERE },
    select: { orgId: true },
  });
  if (!organiser) return [];
  const jobs = await db.botJob.findMany({
    where: { kind: "dm", phone: { in: phones }, aboutKey: { startsWith: GUEST_JOIN_ABOUT_PREFIX }, sentAt: { not: null, gte: since } },
    select: { id: true, orgId: true, aboutKey: true, sentAt: true, text: true, phone: true },
  });
  const byInvitation = new Map<string, Ask>();
  for (const j of jobs) {
    const id = parseGuestJoinAboutKey(j.aboutKey);
    if (!id || !j.sentAt || !j.phone) continue;
    const quoted = !!input.quote && (input.quote.botJobId === j.id || sameText(input.quote.text, j.text));
    const ask: Ask = { key: `club:${id}:${j.id}`, sentAt: j.sentAt, quoted, role: "organiser", invitationId: id, orgId: j.orgId, text: j.text, jobIds: [j.id], phone: j.phone };
    const had = byInvitation.get(id);
    // A quoted copy wins; otherwise the newest.
    if (!had || (quoted && !had.quoted) || (quoted === had.quoted && j.sentAt > had.sentAt)) byInvitation.set(id, ask);
  }
  return [...byInvitation.values()];
}

/** The newest DM MatchTime sent him that is none of the questions: a club
 *  BotJob, a platform job or a scheduled DM, only ones really sent. Run
 *  only when a question is out. */
async function newestOtherDm(userId: string, phones: string[], asks: Ask[]): Promise<Date | null> {
  const botIds = asks.filter((a) => a.role === "organiser").flatMap((a) => a.jobIds);
  const platformIds = asks.filter((a) => a.role === "guest").flatMap((a) => a.jobIds);
  const [bot, platform, scheduled] = await Promise.all([
    db.botJob.findFirst({ where: { kind: "dm", phone: { in: phones }, sentAt: { not: null }, id: { notIn: botIds } }, orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
    db.platformJob.findFirst({ where: { kind: "dm", phone: { in: phones }, sentAt: { not: null }, id: { notIn: platformIds } }, orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
    db.sentNotification.findFirst({ where: { kind: "dm", targetUser: userId, waMessageId: { not: null } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const times = [bot?.sentAt, platform?.sentAt, scheduled?.createdAt].filter((d): d is Date => d instanceof Date);
  return times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null;
}

async function actAsGuest(
  ask: Extract<Ask, { role: "guest" }>,
  answer: "yes" | "no" | "later",
  userId: string,
  now: Date,
  env: Env,
  poolEnv?: () => Promise<Env>,
): Promise<GuestInviteReplyResult | null> {
  // Within 24 hours of his "not now" (Kemal, 8 Dec 2026): a no makes it a
  // firm no, a yes reopens it as his yes. Saying not now again changes
  // nothing, so the DM carries on.
  if (ask.earlier && answer === "later") return null;
  // The tap his reading stands for; none (a "not now" to one of the pool's
  // questions, which have no Not now): nothing changes, the DM carries on.
  const tap = typedPlayerAnswer(ask.origin, answer);
  if (!tap) return null;
  // The pool's own question is answered on the pool's switch as the request
  // resolved it, exactly as My invitations answers it.
  const actEnv = !isGuestInviteOrigin(ask.origin) && poolEnv ? await poolEnv() : env;
  const result = ask.earlier
    ? await takeBackLater({ invitationId: ask.invitationId, userId, answer: tap === "join" ? "join" : "no", now, env: actEnv })
    : await answerAsPlayer({ invitationId: ask.invitationId, userId, answer: tap, now, env: actEnv });
  // Closed meanwhile, already a member, not his: not an answer to anything
  // open, so the DM goes on to the other handlers (review of 4a579542, 6).
  if (result !== "waiting-club" && result !== "link-sent" && result !== "passed-on" && result !== "declined" && result !== "later" && result !== "later-last") return null;
  const firmNo = !!ask.earlier && result === "declined";
  const lang = await guestLanguageFor(userId, ask.orgId);
  const c = guestGroupInviteCopy(lang);
  // His one line, to the number the question went to. When both have said
  // yes, the link (or "passed on") is already on its way: nothing more.
  const key = typedAnswerLine({ origin: ask.origin, result, firmNo });
  const entry = key ? c[key] : null;
  const line = entry === null ? null : typeof entry === "function" ? entry({ club: ask.club }) : entry;
  if (line) await queuePlatformDm({ phone: ask.phone, purpose: "club-invite-reply", refId: ask.invitationId, text: line });
  const handled: GuestInviteReplyHandled = firmNo
    ? "guest-invite-firm-no"
    : result === "declined"
      ? "guest-invite-no"
      : result === "later" || result === "later-last"
        ? "guest-invite-later"
        : "guest-invite-yes";
  return { handled, invitationId: ask.invitationId, outcome: result };
}

async function actAsOrganiser(
  ask: Extract<Ask, { role: "organiser" }>,
  /** The reader never gives an organiser "later" (his "not now" is a no). */
  answer: "yes" | "no" | "later",
  c: { userId: string; guestUserId: string; language: string | null; now: Date; env: Env },
): Promise<GuestInviteReplyResult | null> {
  if (answer === "yes") {
    // The admin group's YES, which is the card's own "Send the invite link".
    const r = await answerJoinRequestInHq({ orgId: ask.orgId, invitationId: ask.invitationId, actorId: c.userId, lang: c.language, now: c.now, env: c.env });
    if (!r) return null;
    await replyToOrganiser(ask.orgId, ask.phone, r.replyText);
    return { handled: "guest-invite-club-yes", invitationId: ask.invitationId, outcome: r.outcome };
  }
  const [waiting] = await invitationsAwaitingClub(ask.orgId, [ask.invitationId]);
  if (!waiting) return null;
  const r = await answerAsClub({ orgId: ask.orgId, userId: c.guestUserId, actorId: c.userId, answer: "no", now: c.now, env: c.env });
  if (!r.ok) return null;
  await replyToOrganiser(ask.orgId, ask.phone, guestGroupInviteCopy(c.language).dm_no_ack({ name: waiting.name }));
  return { handled: "guest-invite-club-no", invitationId: ask.invitationId, outcome: "declined" };
}
