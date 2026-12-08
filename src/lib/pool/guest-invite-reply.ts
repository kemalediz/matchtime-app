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
 *                  His no is "No thanks".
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
 * WHEN A DM IS READ AT ALL. Only with GUEST_GROUP_INVITE_ENABLED on; only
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
import { withOrgAiBudget } from "../ai-budget";
import { REPLY_PRIORITY } from "../dm-reply-priority";
import { isGuestGroupInviteEnabled } from "../guest-group-invite-flag";
import { ORDINARY_MEMBER_WHERE } from "../guest-membership";
import { guestGroupInviteCopy } from "../i18n/guest-group-invite";
import { e164Digits } from "../phone";
import { queuePlatformDm } from "../platform-jobs";
import { answerJoinRequestInHq } from "../pool-ask-words";
import { sameWhatsAppMessage } from "../quoted-message";
import { answerAsClub, answerAsPlayer, invitationsAwaitingClub } from "./club-invitation";
import { guestLanguageFor } from "./guest-group-invite-notify";
import {
  GUEST_INVITE_ORIGIN,
  GUEST_INVITE_REPLY_WINDOW_DAYS,
  GUEST_JOIN_ABOUT_PREFIX,
  inviteQuestionAnswered,
  parseGuestJoinAboutKey,
} from "./guest-group-invite-rules";
import { inviteQuestionForModel, readInviteReply } from "./invite-reply-reader";

type Env = Record<string, string | undefined>;

export type GuestInviteReplyHandled = "guest-invite-yes" | "guest-invite-no" | "guest-invite-answered" | "guest-invite-club-yes" | "guest-invite-club-no";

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
}

const DAY_MS = 86_400_000;
const sameText = (a: string | null | undefined, b: string | null | undefined) => !!a?.trim() && !!b?.trim() && a.trim() === b.trim();

/** One question out to him, as the rules see it, with what acting needs. */
type Ask =
  | { key: string; sentAt: Date; quoted: boolean; role: "guest"; invitationId: string; orgId: string; club: string; text: string | null; jobId: string }
  | { key: string; sentAt: Date; quoted: boolean; role: "organiser"; invitationId: string; orgId: string; text: string | null; jobId: string };

export async function answerGuestInviteReply(input: GuestInviteReplyInput): Promise<GuestInviteReplyResult | null> {
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;
  try {
    if (!isGuestGroupInviteEnabled(env)) return null;
    const phones = [...new Set(input.phones.map((p) => (p ? e164Digits(p) : null)).filter((p): p is string => !!p))];
    if (phones.length === 0) return null;
    const since = new Date(now.getTime() - GUEST_INVITE_REPLY_WINDOW_DAYS * DAY_MS);

    const asks = [...(await guestAsks(input, phones, since)), ...(await organiserAsks(input, phones, since))];
    if (asks.length === 0) return null;

    const newestOtherDmAt = await newestOtherDm(input.userId, phones, asks);
    const pick = inviteQuestionAnswered({
      asks,
      quotedSomething: !!(input.quote && (input.quote.id || input.quote.text || input.quote.botJobId)),
      newestOtherDmAt,
      now,
    });
    const ask = pick ? asks.find((a) => a.key === pick.key) : undefined;
    if (!pick || !ask) return null;

    // An organiser answers only while he is one, and only a question still
    // waiting for the club (his yes given, theirs not, open).
    let club: { name: string; language: string | null } | null = null;
    let guestUserId: string | null = null;
    if (ask.role === "organiser") {
      const row = await db.clubInvitation.findUnique({
        where: { id: ask.invitationId },
        select: { orgId: true, userId: true, status: true, origin: true, playerYesAt: true, clubYesAt: true },
      });
      if (!row || row.orgId !== ask.orgId || row.status !== "open" || row.origin !== GUEST_INVITE_ORIGIN || !row.playerYesAt || row.clubYesAt) return null;
      const organiser = await db.membership.findFirst({
        where: { userId: input.userId, orgId: ask.orgId, leftAt: null, role: { in: ["OWNER", "ADMIN"] }, ...ORDINARY_MEMBER_WHERE },
        select: { role: true },
      });
      if (!organiser) return null;
      club = await db.organisation.findUnique({ where: { id: ask.orgId }, select: { name: true, language: true } });
      if (!club) return null;
      guestUserId = row.userId;
    }

    // One delivery, read once.
    try {
      await db.sentNotification.create({ data: { key: `guest-invite-reply:${input.waMessageId}`, kind: "guest-invite-reply" } });
    } catch {
      return null;
    }

    const clubName = ask.role === "guest" ? ask.club : club!.name;
    const reading = await withOrgAiBudget(ask.orgId, () =>
      readInviteReply(input.text, {
        now,
        role: ask.role,
        club: clubName,
        question: inviteQuestionForModel(ask.role, clubName, ask.role === "guest" ? ask.text : null),
        askedAt: ask.sentAt,
        quoted: pick.quoted,
      }),
    );
    console.log(`[guest-invite-reply] ${input.userId}: ${ask.role} reply to invitation ${ask.invitationId} read ${reading.answer} (${reading.confidence.toFixed(2)})`);
    if (reading.answer === "neither") return null;

    if (ask.role === "guest") return await actAsGuest(ask, reading.answer, input.userId, phones[0], now, env);
    return await actAsOrganiser(ask, reading.answer, { userId: input.userId, guestUserId: guestUserId!, phone: phones[0], language: club!.language, now, env });
  } catch (err) {
    console.error(`[guest-invite-reply] ${input.userId}: reply not read:`, err instanceof Error ? err.message : "failed");
    return null;
  }
}

/** His open guest questions (his own yes not given yet) whose DM reached
 *  this number in the window. */
async function guestAsks(input: GuestInviteReplyInput, phones: string[], since: Date): Promise<Ask[]> {
  const invs = await db.clubInvitation.findMany({
    where: { userId: input.userId, status: "open", origin: GUEST_INVITE_ORIGIN, playerYesAt: null },
    select: { id: true, orgId: true, org: { select: { name: true } } },
  });
  if (invs.length === 0) return [];
  const jobs = await db.platformJob.findMany({
    where: { kind: "dm", purpose: "club-invite-ask", refId: { in: invs.map((i) => i.id) }, phone: { in: phones }, sentAt: { not: null, gte: since } },
    select: { id: true, refId: true, sentAt: true, waMessageId: true, text: true },
  });
  const out: Ask[] = [];
  for (const j of jobs) {
    const i = invs.find((x) => x.id === j.refId);
    if (!i || !j.sentAt) continue;
    const quoted = !!input.quote && ((!!input.quote.id && sameWhatsAppMessage(input.quote.id, j.waMessageId)) || sameText(input.quote.text, j.text));
    out.push({ key: `guest:${i.id}`, sentAt: j.sentAt, quoted, role: "guest", invitationId: i.id, orgId: i.orgId, club: i.org.name, text: j.text, jobId: j.id });
  }
  return out;
}

/** The organisers' "wants to join" DM copies that reached this number in
 *  the window, newest per invitation. */
async function organiserAsks(input: GuestInviteReplyInput, phones: string[], since: Date): Promise<Ask[]> {
  const jobs = await db.botJob.findMany({
    where: { kind: "dm", phone: { in: phones }, aboutKey: { startsWith: GUEST_JOIN_ABOUT_PREFIX }, sentAt: { not: null, gte: since } },
    select: { id: true, orgId: true, aboutKey: true, sentAt: true, text: true },
  });
  const byInvitation = new Map<string, Ask>();
  for (const j of jobs) {
    const id = parseGuestJoinAboutKey(j.aboutKey);
    if (!id || !j.sentAt) continue;
    const quoted = !!input.quote && (input.quote.botJobId === j.id || sameText(input.quote.text, j.text));
    const ask: Ask = { key: `club:${id}:${j.id}`, sentAt: j.sentAt, quoted, role: "organiser", invitationId: id, orgId: j.orgId, text: j.text, jobId: j.id };
    const had = byInvitation.get(id);
    // A quoted copy wins; otherwise the newest.
    if (!had || (quoted && !had.quoted) || (quoted === had.quoted && j.sentAt > had.sentAt)) byInvitation.set(id, ask);
  }
  return [...byInvitation.values()];
}

/** The newest DM MatchTime sent him that is none of the questions: a club
 *  BotJob, a platform job or a scheduled DM, only ones really sent. */
async function newestOtherDm(userId: string, phones: string[], asks: Ask[]): Promise<Date | null> {
  const botIds = asks.filter((a) => a.role === "organiser").map((a) => a.jobId);
  const platformIds = asks.filter((a) => a.role === "guest").map((a) => a.jobId);
  const [bot, platform, scheduled] = await Promise.all([
    db.botJob.findFirst({ where: { kind: "dm", phone: { in: phones }, sentAt: { not: null }, id: { notIn: botIds } }, orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
    db.platformJob.findFirst({ where: { kind: "dm", phone: { in: phones }, sentAt: { not: null }, id: { notIn: platformIds } }, orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
    db.sentNotification.findFirst({ where: { kind: "dm", targetUser: userId, waMessageId: { not: null } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const times = [bot?.sentAt, platform?.sentAt, scheduled?.createdAt].filter((d): d is Date => d instanceof Date);
  return times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null;
}

async function actAsGuest(ask: Extract<Ask, { role: "guest" }>, answer: "yes" | "no", userId: string, phone: string, now: Date, env: Env): Promise<GuestInviteReplyResult> {
  const result = await answerAsPlayer({ invitationId: ask.invitationId, userId, answer: answer === "yes" ? "join" : "no", now, env });
  const base = { invitationId: ask.invitationId, outcome: result };
  const lang = await guestLanguageFor(userId, ask.orgId);
  const c = guestGroupInviteCopy(lang);
  // His one line. When both have said yes, the link (or "passed on") is
  // already on its way from the state machine: nothing more from here.
  const line = result === "waiting-club" ? c.reply_yes_waiting({ club: ask.club }) : result === "declined" ? c.reply_no({ club: ask.club }) : null;
  if (line) await queuePlatformDm({ phone, purpose: "club-invite-reply", refId: ask.invitationId, text: line });
  if (result === "waiting-club" || result === "link-sent" || result === "passed-on") return { handled: "guest-invite-yes", ...base };
  if (result === "declined") return { handled: "guest-invite-no", ...base };
  // Closed meanwhile, or already a member: answered, nothing to say.
  return { handled: "guest-invite-answered", ...base };
}

async function actAsOrganiser(
  ask: Extract<Ask, { role: "organiser" }>,
  answer: "yes" | "no",
  c: { userId: string; guestUserId: string; phone: string; language: string | null; now: Date; env: Env },
): Promise<GuestInviteReplyResult | null> {
  const reply = (text: string) => db.botJob.create({ data: { orgId: ask.orgId, kind: "dm", phone: c.phone, text, ...REPLY_PRIORITY } });
  if (answer === "yes") {
    // The admin group's YES, which is the card's own "Send the invite link".
    const r = await answerJoinRequestInHq({ orgId: ask.orgId, invitationId: ask.invitationId, actorId: c.userId, lang: c.language, now: c.now, env: c.env });
    if (!r) return null;
    await reply(r.replyText);
    return { handled: "guest-invite-club-yes", invitationId: ask.invitationId, outcome: r.outcome };
  }
  const [waiting] = await invitationsAwaitingClub(ask.orgId, [ask.invitationId]);
  if (!waiting) return null;
  const r = await answerAsClub({ orgId: ask.orgId, userId: c.guestUserId, actorId: c.userId, answer: "no", now: c.now, env: c.env });
  if (!r.ok) return { handled: "guest-invite-answered", invitationId: ask.invitationId, outcome: r.reason };
  await reply(guestGroupInviteCopy(c.language).dm_no_ack({ name: waiting.name }));
  return { handled: "guest-invite-club-no", invitationId: ask.invitationId, outcome: "declined" };
}
