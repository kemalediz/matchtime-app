/**
 * JOINING A CLUB'S GROUP: THE FLOW (local player pool L8, 2026-10-24).
 * Thin I/O around the pure rules (`club-invitation-rules.ts` for the
 * invitation's life, `club-invite.ts` for the card, `invite-link.ts` for
 * where the link comes from). Approved spec: "Joining the group", "Guest
 * players in the app" (Invite to club), "My invitations".
 *
 *   sweepClubInvitations   on every platform poll: the after-game question
 *                          (an hour after the game), the daily reminder to
 *                          a player who has not answered (T562),
 *                          invitations the club never answered, and invite
 *                          code jobs that never came back.
 *   answerAsPlayer         Join / No thanks (and, on a guest's question,
 *                          Not now) on My invitations.
 *   answerAsClub           the organisers' tap on the guest card (Invite to
 *                          club, Send the invite link, Not now).
 *   onInviteCodeReported   the Pi read the group's invite code (or could not).
 *   deliverWaitingLinks    a link was pasted: approved guests waiting get it.
 *   adoptGuestWhoJoined    he is in the WhatsApp group (any route): an
 *                          ordinary member; waiting invitations closed.
 *
 * PRIVACY. The link is written into ONE message: `link_dm`, queued by
 * `queueLinkDm`, to the phone of the invitation's own user, only once both
 * yeses are stored (status "accepted"), and only once (`linkSentAt` is the
 * compare-and-set). Nothing else here puts the link in any text. The
 * organisers' notices name the guest by first name and last initial and
 * carry no number; the guest's DMs name the club only.
 *
 * NO MODEL. Every answer is a tap on a page (decision L8.3): an admin's
 * answer in his own words in HQ would need a new "waiting" line in the HQ
 * router's context, a prompt change this slice may not make.
 *
 * Only a club with the pool switched on (`featurePlayerPool`) is asked
 * after a game (decision log #2: shipping this changes no live club).
 *
 * THE PLATFORM SWITCH (2026-10-28, review of #430; decision log P.4): while
 * the owner has the pool OFF (or the switch is not resolved for the call),
 * no new invitation is made (Invite to club, HQ YES, the after-game
 * question) and no link DM goes. Nothing is closed: an accepted invitation
 * waits, and the sweep sends its link once the pool is on again.
 *
 * A GUEST WHO PLAYED (origin `guest-after-game`, Kemal 8 Dec 2026,
 * `guest-group-invite-rules.ts`): the same invitation, switched by
 * GUEST_GROUP_INVITE_ENABLED instead of the pool's switches, for any club
 * with a WhatsApp group. Three differences, each marked GUEST below: the
 * organisers' question is Kemal's wording (`tellClubGuestWantsJoin`), the
 * guest is never told a no (no `closed_dm`), and with no link to send the
 * organisers get his number to add him (`handOverToOrganisers`).
 */
import { db } from "../db";
import { appUrl } from "../app-url";
import { sendAdminNotice } from "../admin-channel";
import { joinRequestRef } from "../admin-group-pool-refs";
import { dayLabel } from "../i18n/dates";
import { inviteCopy } from "../i18n/pool-invite";
import { normaliseLang, type Lang } from "../i18n/lang";
import { keepGuestAsMember } from "../partner-guest";
import { cancelQueuedPlatformDms, queuePlatformDm, queuePlatformInviteCode, type PlatformDmClient, type PlatformJobOutcome } from "../platform-jobs";
import { readPostState } from "../group-postability-store";
import { GUEST_MEMBER_WHERE, partnerHomeClubOf } from "../guest-membership";
import { QUIET_HOURS_SELECT, quietHoursOf } from "../message-hours";
import { loadGuestFacts } from "./guest-report-loader";
import { buildGuestPlayers, guestDisplayName, invitationResult } from "./guest-report";
import type { InviteToClubResult, InviteToClubState } from "./club-invite";
import { notPlayedKey } from "../match-cancel-keys";
import {
  afterGameAskDue,
  inClubGroup,
  blocksAfterGameAsk,
  afterGameKickoffRange,
  clubSilentBefore,
  invitationStep,
  inviteReminderAskedSince,
  inviteReminderDue,
  inviteReminderTimingDue,
  INVITE_REMINDER_RULES,
  REMINDED_ORIGINS,
  type InvitationEffect,
  type InvitationEvent,
  type InvitationFacts,
} from "./club-invitation-rules";
import { INVITE_LINK_SETTINGS_PATH, groupInviteLinkFromCode, inviteLinkSource, isGroupInviteCodeJobsOn, type InviteLinkSource } from "./invite-link";
import { buildPoolInvitationsLink } from "./links";
import { isPoolOffersEnabled, poolOffersOpenForClub } from "./flags";
import { isGuestGroupInviteEnabled } from "../guest-group-invite-flag";
import {
  GUEST_INVITE_LATER_KIND,
  GUEST_INVITE_MAX_ASKS,
  GUEST_INVITE_ORIGIN,
  guestAsksSoFar,
  guestInviteLaterKey,
  isGuestInviteOrigin,
  laterTakeBackOpen,
} from "./guest-group-invite-rules";
import { handOverToOrganisers, handedOver, tellClubGuestWantsJoin } from "./guest-group-invite-notify";
import { consentWithdrawn } from "./invitation-consent";

type Env = Record<string, string | undefined>;

/** Where the organisers answer a guest who wants to join. */
export const GUEST_HISTORY_PATH = "/admin/guests?tab=history";

/** An invite code job not reported within this is taken as failed. */
const INVITE_CODE_STALE_MS = 10 * 60_000;
/** After the Pi failed to read the code, it is not asked again for this long
 *  (the pasted link, or the organisers' one notice, in between). */
const INVITE_CODE_RETRY_MS = 6 * 3600_000;

const INVITATION_SELECT = {
  id: true,
  orgId: true,
  userId: true,
  matchId: true,
  status: true,
  origin: true,
  clubYesAt: true,
  playerYesAt: true,
  declinedBy: true,
  closedAt: true,
  linkSentAt: true,
  createdAt: true,
} as const;

type InvitationRow = InvitationFacts & { id: string; orgId: string; userId: string; matchId: string | null; linkSentAt: Date | null };

// ── Small reads ────────────────────────────────────────────────────────

/** GUEST: is this invitation's flow switched on? A guest's invitation runs
 *  on GUEST_GROUP_INVITE_ENABLED, every other on the pool's platform switch. */
function flowOn(origin: string | null | undefined, env: Env): boolean {
  return isGuestInviteOrigin(origin) ? isGuestGroupInviteEnabled(env) : isPoolOffersEnabled(env);
}

/** Where this club's link would come from now. */
export async function loadLinkSource(orgId: string, env: Env = process.env): Promise<InviteLinkSource> {
  const org = await db.organisation.findUnique({ where: { id: orgId }, select: { whatsappGroupId: true, groupInviteLink: true } });
  if (!org) return { kind: "none" };
  const state = org.whatsappGroupId ? await readPostState(org.whatsappGroupId) : null;
  return inviteLinkSource({
    groupId: org.whatsappGroupId,
    botIsAdmin: state?.botIsAdmin === true,
    codeJobsOn: isGroupInviteCodeJobsOn(env),
    pastedLink: org.groupInviteLink,
  });
}

/** The language of his DMs: his pool profile's, else his home club's (a
 *  partner guest), else this club's. */
async function guestLanguage(userId: string, orgId: string): Promise<Lang> {
  const [profile, membership, club] = await Promise.all([
    db.poolProfile.findUnique({ where: { userId }, select: { language: true } }),
    db.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: { guestFromOrgId: true } }),
    db.organisation.findUnique({ where: { id: orgId }, select: { language: true } }),
  ]);
  if (profile?.language) return normaliseLang(profile.language);
  const homeId = partnerHomeClubOf(membership);
  if (homeId) {
    const home = await db.organisation.findUnique({ where: { id: homeId }, select: { language: true } });
    if (home) return normaliseLang(home.language);
  }
  return normaliseLang(club?.language);
}

async function clubOf(orgId: string): Promise<{ name: string; language: Lang } | null> {
  const o = await db.organisation.findUnique({ where: { id: orgId }, select: { name: true, language: true } });
  return o ? { name: o.name, language: normaliseLang(o.language) } : null;
}

async function phoneOf(userId: string): Promise<string | null> {
  return (await db.user.findUnique({ where: { id: userId }, select: { phoneNumber: true } }))?.phoneNumber ?? null;
}

/** In the club's WhatsApp group already (review L6; since Kemal, 8 Dec
 *  2026, the group, not membership: a member never seen in the group may
 *  still join it, `inClubGroup`). */
async function isInClubGroup(orgId: string, userId: string): Promise<boolean> {
  const m = await db.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: { leftAt: true, lastSeenInGroupAt: true } });
  return inClubGroup(m ? { leftAt: m.leftAt, lastSeenInGroupAt: m.lastSeenInGroupAt ?? null } : null);
}

/** The card's state for one guest, from the database (never the page). */
export async function guestInviteState(orgId: string, userId: string, now: Date): Promise<InviteToClubState> {
  const facts = await loadGuestFacts(orgId, { userIds: [userId], now });
  const card = buildGuestPlayers({ orgId, now, lang: "en", games: facts.games, people: facts.people }).cards[userId];
  return card?.invite ?? "hidden";
}

// ── Stepping an invitation ─────────────────────────────────────────────

/**
 * Apply one event: the pure step, then a compare-and-set on the row as it
 * was read (status and both yeses), so two taps at once cannot both win;
 * then the effects. Returns false when the step refused or the race was
 * lost.
 */
async function step(
  inv: InvitationRow,
  ev: InvitationEvent,
  now: Date,
  env: Env,
  /** A marker written in the same transaction as the patch (a guest's
   *  "not now", `guestInviteLaterKey`): both or neither. */
  marker?: { key: string; kind: string },
): Promise<{ ok: boolean; effects: InvitationEffect[] }> {
  const s = invitationStep(inv, ev);
  if (!s.ok) return { ok: false, effects: [] };
  const where = { id: inv.id, status: "open", clubYesAt: inv.clubYesAt, playerYesAt: inv.playerYesAt };
  const count = marker
    ? await db.$transaction(async (tx) => {
        const r = await tx.clubInvitation.updateMany({ where, data: s.patch });
        if (r.count !== 1) return r.count;
        await tx.sentNotification.create({ data: { key: marker.key, kind: marker.kind, targetUser: inv.userId } });
        return 1;
      })
    : (await db.clubInvitation.updateMany({ where, data: s.patch })).count;
  if (count !== 1) return { ok: false, effects: [] };
  // No longer open, or he answered: a reminder still queued is no longer true (T562).
  if ((s.patch.status || s.patch.playerYesAt) && (REMINDED_ORIGINS as readonly string[]).includes(inv.origin)) {
    try {
      await cancelQueuedPlatformDms({ purposes: ["club-invite-reminder"], refIds: [inv.id], reason: "the invitation was answered or closed", now });
    } catch (err) {
      console.error(`[club-invite] taking back the reminder for invitation ${inv.id} failed:`, err instanceof Error ? err.message : "failed");
    }
  }
  await runEffects({ ...inv, ...s.patch } as InvitationRow, s.effects, now, env);
  return { ok: true, effects: s.effects };
}

/** What a step that won asks for: the link, the organisers' question, the
 *  closing DM. Each failure is logged; none undoes the step. */
async function runEffects(next: InvitationRow, effects: InvitationEffect[], now: Date, env: Env): Promise<void> {
  const inv = next;
  for (const effect of effects) {
    try {
      if (effect === "send-link") await deliverInviteLink(next.id, now, env);
      else if (effect === "tell-club-wants-join") {
        if (isGuestInviteOrigin(next.origin)) await tellClubGuestWantsJoin(next, now);
        else await tellClubWantsJoin(next, now, env);
      }
      // GUEST: never told a no (Kemal, 8 Dec 2026: "tell nobody anything hurtful").
      else if (effect === "tell-guest-closed" && !isGuestInviteOrigin(next.origin)) await tellGuestClosed(next);
    } catch (err) {
      console.error(`[club-invite] ${effect} for invitation ${inv.id} failed:`, err instanceof Error ? err.message : "failed");
    }
  }
}

// ── The guest's answer (My invitations) ────────────────────────────────

/** passed-on: a guest's invitation with no link to send; his number went
 *  to the organisers, who add him (review of 2c0fab5a, 4).
 *  later / later-last: a guest's "not now" (Kemal, 8 Dec 2026): closed like
 *  a no, asked again after his next game; "later-last" when that was the
 *  last ask this club may make (`GUEST_INVITE_MAX_ASKS`). */
export type PlayerAnswerResult = "waiting-club" | "link-sent" | "passed-on" | "declined" | "later" | "later-last" | "closed" | "member" | "not-yours";

/**
 * "later" (Not now) is a guest's own question only: closed exactly as his
 * "No thanks" (the organisers' side sees a no), plus the marker that lets
 * the next game he plays ask again (`guestAskBlocked`). On any other
 * question it is a plain no.
 */
export async function answerAsPlayer(args: { invitationId: string; userId: string; answer: "join" | "no" | "later"; now?: Date; env?: Env }): Promise<PlayerAnswerResult> {
  const now = args.now ?? new Date();
  const env = args.env ?? process.env;
  const inv = (await db.clubInvitation.findUnique({ where: { id: args.invitationId }, select: INVITATION_SELECT })) as InvitationRow | null;
  if (!inv || inv.userId !== args.userId) return "not-yours";
  if (inv.status !== "open") return "closed";
  // GUEST: with its switch off a guest's invitation takes no answer.
  if (isGuestInviteOrigin(inv.origin) && !isGuestGroupInviteEnabled(env)) return "closed";
  if (args.answer === "join" && (await isInClubGroup(inv.orgId, inv.userId))) return "member";
  const later = args.answer === "later" && isGuestInviteOrigin(inv.origin);
  const done = await step(
    inv,
    args.answer === "join" ? { kind: "player-yes", at: now } : { kind: "player-no", at: now },
    now,
    env,
    later ? { key: guestInviteLaterKey(inv.id), kind: GUEST_INVITE_LATER_KIND } : undefined,
  );
  if (!done.ok) return "closed";
  if (later) return (await asksSoFar(inv.orgId, inv.userId)) >= GUEST_INVITE_MAX_ASKS ? "later-last" : "later";
  if (args.answer !== "join") return "declined";
  // GUEST: only what really happened (review of 2c0fab5a, 4): the link
  // queued or the Pi asked for it ("on its way"), his number passed to the
  // organisers, or neither yet (no admin channel to hand over to).
  if (isGuestInviteOrigin(inv.origin) && done.effects.includes("send-link") && flowOn(inv.origin, env)) return guestLinkOutcome(inv.id);
  // With the platform switch off the link is held (`deliverInviteLink`): he
  // is still waiting, and the sweep sends it once the pool is on again.
  return done.effects.includes("send-link") && flowOn(inv.origin, env) ? "link-sent" : "waiting-club";
}

/** Thrown inside a transaction to roll it back (the marker comes back). */
class TakeBackLost extends Error {}

/**
 * His "not now" taken back within `GUEST_INVITE_TAKE_BACK_HOURS` (Kemal,
 * 8 Dec 2026), from a reply in words (`guest-invite-reply.ts`):
 *
 *   no    a firm no: the "not now" marker is removed, so the invitation is
 *         exactly what a "No thanks" leaves and no later game asks again
 *         (`guestAskBlocked`). Nobody is told anything.
 *   join  reopened as HIS yes, in one transaction with the marker removed
 *         (the marker is the lock: of two replies at once only one finds
 *         it): the row goes back to open with his yes, compare-and-set on
 *         the row as read. Any club answer from before his not now is
 *         cleared. The step is the state machine's own player-yes, so its
 *         effects are the normal yes flow: the organisers are asked afresh
 *         and must agree before any link goes.
 *
 * "declined" (firm no), the normal yes results, "member", or "closed" when
 * it can no longer be taken back (over 24 hours, a firm no already, the
 * race lost, a newer question of the club open: the one-open index).
 */
export async function takeBackLater(args: { invitationId: string; userId: string; answer: "join" | "no"; now?: Date; env?: Env }): Promise<PlayerAnswerResult> {
  const now = args.now ?? new Date();
  const env = args.env ?? process.env;
  const inv = (await db.clubInvitation.findUnique({ where: { id: args.invitationId }, select: INVITATION_SELECT })) as InvitationRow | null;
  if (!inv || inv.userId !== args.userId) return "not-yours";
  if (!isGuestGroupInviteEnabled(env)) return "closed";
  // The marker itself is checked by removing it, below.
  if (!laterTakeBackOpen({ ...inv, later: true }, now)) return "closed";
  const markerKey = guestInviteLaterKey(inv.id);

  if (args.answer === "no") {
    const { count } = await db.sentNotification.deleteMany({ where: { key: markerKey } });
    return count === 1 ? "declined" : "closed";
  }

  if (await isInClubGroup(inv.orgId, inv.userId)) return "member";
  // A club decision from before his not now does not count (review of
  // 7bc53631, 2): reopened with no club answer, so his yes asks the
  // organisers afresh and both must agree after it.
  const reopened: InvitationRow = { ...inv, status: "open", declinedBy: null, closedAt: null, clubYesAt: null };
  const s = invitationStep(reopened, { kind: "player-yes", at: now });
  if (!s.ok) return "closed";
  const data = { status: "open", declinedBy: null, closedAt: null, clubYesAt: null, clubYesById: null, ...s.patch };
  try {
    await db.$transaction(async (tx) => {
      const gone = await tx.sentNotification.deleteMany({ where: { key: markerKey } });
      if (gone.count !== 1) throw new TakeBackLost();
      const r = await tx.clubInvitation.updateMany({
        where: { id: inv.id, status: "declined", declinedBy: "player", closedAt: inv.closedAt, clubYesAt: inv.clubYesAt, playerYesAt: inv.playerYesAt },
        data,
      });
      if (r.count !== 1) throw new TakeBackLost();
    });
  } catch (err) {
    if (err instanceof TakeBackLost || (err as { code?: string })?.code === "P2002") return "closed";
    throw err;
  }
  await runEffects({ ...reopened, ...s.patch } as InvitationRow, s.effects, now, env);
  if (s.effects.includes("send-link") && flowOn(inv.origin, env)) return guestLinkOutcome(inv.id);
  return "waiting-club";
}

/** How many times this club has asked him (this ask included). */
async function asksSoFar(orgId: string, userId: string): Promise<number> {
  const rows = await db.clubInvitation.findMany({ where: { orgId, userId }, select: { status: true, origin: true, matchId: true } });
  const withdrawnFor = [...new Set(rows.filter((r) => r.status === "withdrawn" && r.matchId).map((r) => r.matchId as string))];
  const notPlayed = new Set(
    withdrawnFor.length
      ? (await db.sentNotification.findMany({ where: { key: { in: withdrawnFor.map(notPlayedKey) } }, select: { matchId: true } })).map((r) => r.matchId as string)
      : [],
  );
  return guestAsksSoFar(rows, notPlayed);
}

async function guestLinkOutcome(invitationId: string): Promise<"link-sent" | "passed-on" | "waiting-club"> {
  const row = await db.clubInvitation.findUnique({ where: { id: invitationId }, select: { linkSentAt: true, handedOverAt: true } });
  if (row?.linkSentAt) return "link-sent";
  if (row?.handedOverAt) return "passed-on";
  const job = await db.platformJob.findFirst({ where: { kind: "invite-code", refId: invitationId, status: { in: ["queued", "claimed"] } }, select: { id: true } });
  return job ? "link-sent" : "waiting-club";
}

// ── The organisers' tap (the guest card) ───────────────────────────────

/** The actor is an owner or admin of `orgId` (the action checked). */
export async function answerAsClub(args: { orgId: string; userId: string; actorId: string; answer: "yes" | "no"; now?: Date; env: Env }): Promise<InviteToClubResult> {
  const now = args.now ?? new Date();
  const env = args.env;
  // Live clubs unchanged (review M4), and nothing while the platform switch
  // is off (review of #430): the pool's one rule. Nothing is written.
  //
  // GUEST: an open invitation from a guest who played answers on its own
  // switch, in any club with a group; every other tap keeps the pool's rule.
  const open = (await db.clubInvitation.findFirst({ where: { orgId: args.orgId, userId: args.userId, status: "open" }, select: INVITATION_SELECT })) as InvitationRow | null;
  const guestInvite = !!open && isGuestInviteOrigin(open.origin);
  if (guestInvite) {
    if (!isGuestGroupInviteEnabled(env)) return { ok: false, reason: "not-allowed" };
  } else {
    const pool = await db.organisation.findUnique({ where: { id: args.orgId }, select: { featurePlayerPool: true } });
    if (!poolOffersOpenForClub(pool, env)) return { ok: false, reason: "not-allowed" };
  }
  const state = await guestInviteState(args.orgId, args.userId, now);

  if (args.answer === "no") {
    if (state !== "requested" || !open) return { ok: false, reason: "not-eligible" };
    const done = await step(open, { kind: "club-no", at: now, byUserId: args.actorId }, now, env);
    return done.ok ? { ok: true, state: await guestInviteState(args.orgId, args.userId, now) } : { ok: false, reason: "failed" };
  }

  if (state === "invited" || state === "link-sent" || state === "approved" || state === "handed-over") return { ok: false, reason: "already-invited" };
  if (state !== "available" && state !== "requested") return { ok: false, reason: "not-eligible" };
  // GUEST: no link is no refusal; the organisers are given his number.
  if (!guestInvite && (await loadLinkSource(args.orgId, env)).kind === "none") return { ok: false, reason: "no-link" };

  if (open) {
    const done = await step(open, { kind: "club-yes", at: now, byUserId: args.actorId }, now, env);
    return done.ok ? { ok: true, state: await guestInviteState(args.orgId, args.userId, now) } : { ok: false, reason: "failed" };
  }

  // A new invitation: the organiser's tap is the club's yes; he is asked.
  const phone = await phoneOf(args.userId);
  const club = await clubOf(args.orgId);
  if (!phone || !club) return { ok: false, reason: "not-eligible" };
  const lang = await guestLanguage(args.userId, args.orgId);
  const link = await buildPoolInvitationsLink(args.userId);
  try {
    await db.$transaction(async (tx) => {
      const inv = await tx.clubInvitation.create({
        data: { orgId: args.orgId, userId: args.userId, origin: "organiser", invitedByUserId: args.actorId, clubYesAt: now, clubYesById: args.actorId, createdAt: now },
        select: { id: true },
      });
      await queuePlatformDm({
        phone,
        purpose: "club-invite-ask",
        refId: inv.id,
        text: inviteCopy(lang).ask_organiser({ club: club.name, link }),
        sendAfter: null,
        client: tx as unknown as PlatformDmClient,
      });
    });
  } catch (err) {
    // The partial unique index: another tap, or the after-game question,
    // opened one a moment ago (review L2). The tap is then the club's yes
    // on that one.
    if ((err as { code?: string })?.code === "P2002") {
      const won = (await db.clubInvitation.findFirst({ where: { orgId: args.orgId, userId: args.userId, status: "open" }, select: INVITATION_SELECT })) as InvitationRow | null;
      if (!won || won.clubYesAt) return { ok: false, reason: "already-invited" };
      const done = await step(won, { kind: "club-yes", at: now, byUserId: args.actorId }, now, env);
      return done.ok ? { ok: true, state: "invited" } : { ok: false, reason: "already-invited" };
    }
    console.error(`[club-invite] org ${args.orgId}: invite failed:`, err instanceof Error ? err.message : "failed");
    return { ok: false, reason: "failed" };
  }
  return { ok: true, state: "invited" };
}

/**
 * Each guest's OPEN invitation from this club, by where it came from: a
 * guest's own after-game question ("guest") or the pool's ("pool"). The
 * guest card uses it so a button never shows that only fails (review of
 * 2c0fab5a, 6, `guestCardInvite`).
 */
export async function openInvitationOrigins(orgId: string): Promise<Map<string, "guest" | "pool">> {
  const rows = await db.clubInvitation.findMany({ where: { orgId, status: "open" }, select: { userId: true, origin: true } });
  return new Map(rows.map((r) => [r.userId, isGuestInviteOrigin(r.origin) ? "guest" : "pool"] as const));
}

/**
 * The invitations among `ids` still waiting for the club's answer (his yes
 * given, the club's not, open), each with the name the organisers' notice
 * gave him (first name and last initial). For the admin group's YES (L10,
 * `pool-ask-words.ts`).
 */
export async function invitationsAwaitingClub(orgId: string, ids: string[]): Promise<Array<{ id: string; userId: string; name: string }>> {
  if (ids.length === 0) return [];
  const rows = await db.clubInvitation.findMany({
    where: { id: { in: ids }, orgId, status: "open", playerYesAt: { not: null }, clubYesAt: null },
    select: { id: true, userId: true },
  });
  const lang = (await clubOf(orgId))?.language ?? "en";
  const out: Array<{ id: string; userId: string; name: string }> = [];
  for (const r of rows ?? []) out.push({ id: r.id, userId: r.userId, name: await guestNameFor(r.userId, lang) });
  return out;
}

// ── The link ───────────────────────────────────────────────────────────

/**
 * The ONE place the link is put in a message. Only for an ACCEPTED
 * invitation, once: `linkSentAt` is stamped by compare-and-set in the same
 * transaction as the DM is queued.
 */
async function queueLinkDm(invitationId: string, link: string, now: Date): Promise<boolean> {
  const inv = await db.clubInvitation.findUnique({ where: { id: invitationId }, select: { id: true, orgId: true, userId: true, status: true, linkSentAt: true, playerYesAt: true } });
  if (!inv || inv.status !== "accepted" || inv.linkSentAt) return false;
  if (await consentWithdrawn(inv.userId)) return false;
  const [phone, club, lang] = await Promise.all([phoneOf(inv.userId), clubOf(inv.orgId), guestLanguage(inv.userId, inv.orgId)]);
  if (!phone || !club) return false;
  return db.$transaction(async (tx) => {
    const { count } = await tx.clubInvitation.updateMany({ where: { id: inv.id, status: "accepted", linkSentAt: null }, data: { linkSentAt: now } });
    if (count !== 1) return false;
    await queuePlatformDm({
      phone,
      purpose: "club-invite-link",
      refId: inv.id,
      text: inviteCopy(lang).link_dm({ club: club.name, link }),
      sendAfter: null,
      client: tx as unknown as PlatformDmClient,
    });
    return true;
  });
}

/** Both said yes: the link from where the club's source says, or the
 *  organisers are told how (once). Idempotent. */
export async function deliverInviteLink(
  invitationId: string,
  now: Date,
  env: Env = process.env,
  /** preferPasted: a link an organiser has just pasted goes first.
   *  skipBot: the Pi's last try failed lately; do not ask it again yet. */
  opts: { preferPasted?: boolean; skipBot?: boolean } = {},
): Promise<"queued" | "asked-pi" | "no-link" | "nothing" | "held"> {
  const inv = await db.clubInvitation.findUnique({ where: { id: invitationId }, select: { id: true, orgId: true, userId: true, status: true, linkSentAt: true, origin: true } });
  if (!inv || inv.status !== "accepted" || inv.linkSentAt) return "nothing";
  // The platform switch off: held, untouched; the sweep sends it once on.
  // GUEST: a guest's invitation holds on its own switch instead.
  if (!flowOn(inv.origin, env)) return "held";
  // GUEST: already handed over to the organisers (they add him), or in the
  // group already: no link goes later.
  if (isGuestInviteOrigin(inv.origin) && ((await handedOver(inv.id)) || (await isInClubGroup(inv.orgId, inv.userId)))) return "nothing";
  if (await consentWithdrawn(inv.userId)) return "nothing";
  const source = await loadLinkSource(inv.orgId, env);
  // A link an organiser has just pasted is what he expects to go out now.
  if (source.kind === "bot" && source.fallback && (opts.preferPasted || opts.skipBot)) return (await queueLinkDm(inv.id, source.fallback, now)) ? "queued" : "nothing";
  if (source.kind === "bot") {
    const job = opts.skipBot ? null : await queuePlatformInviteCode({ groupId: source.groupId, refId: inv.id });
    if (job && "id" in job) return "asked-pi";
    if (source.fallback) return (await queueLinkDm(inv.id, source.fallback, now)) ? "queued" : "nothing";
    // MatchTime IS an admin, so "make MatchTime an admin" would be wrong
    // (review L1): the organisers are asked to paste the link.
    await tellClubNoLink(inv, now, "link-failed");
    return "no-link";
  }
  if (source.kind === "pasted") return (await queueLinkDm(inv.id, source.link, now)) ? "queued" : "nothing";
  await tellClubNoLink(inv, now, "no-link");
  return "no-link";
}

/** The route's hook for an "invite-code" job's report (pool L8). */
export async function onInviteCodeReported(jobId: string, result: PlatformJobOutcome, now: Date, env: Env): Promise<void> {
  const job = await db.platformJob.findUnique({ where: { id: jobId }, select: { kind: true, refId: true } });
  if (!job || job.kind !== "invite-code" || !job.refId) return;
  // The platform switch went off meanwhile: no link goes; the invitation
  // waits and the sweep asks again once the pool is on. GUEST: its own switch.
  const owner = await db.clubInvitation.findUnique({ where: { id: job.refId }, select: { origin: true } });
  if (!flowOn(owner?.origin, env)) return;
  const link = result.outcome === "sent" ? groupInviteLinkFromCode(result.inviteCode) : null;
  if (link && (await queueLinkDm(job.refId, link, now))) return;
  if (link) return; // sent already, or no longer accepted
  await inviteCodeFailed(job.refId, now);
}

/** The Pi could not read the code: the pasted link if there is one, else
 *  the organisers are told (once). */
async function inviteCodeFailed(invitationId: string, now: Date): Promise<void> {
  const inv = await db.clubInvitation.findUnique({ where: { id: invitationId }, select: { id: true, orgId: true, userId: true, status: true, linkSentAt: true, origin: true } });
  if (!inv || inv.status !== "accepted" || inv.linkSentAt) return;
  const org = await db.organisation.findUnique({ where: { id: inv.orgId }, select: { groupInviteLink: true } });
  if (org?.groupInviteLink && (await queueLinkDm(inv.id, org.groupInviteLink, now))) return;
  await tellClubNoLink(inv, now, "link-failed");
}

/** A link was just pasted: every approved guest still waiting for one gets it. */
export async function deliverWaitingLinks(orgId: string, now: Date = new Date(), env: Env = process.env): Promise<number> {
  const waiting = await db.clubInvitation.findMany({ where: { orgId, status: "accepted", linkSentAt: null }, select: { id: true } });
  let sent = 0;
  for (const w of waiting) if ((await deliverInviteLink(w.id, now, env, { preferPasted: true })) === "queued") sent++;
  return sent;
}

// ── Telling people ─────────────────────────────────────────────────────

/** Once per key (the notice table's unique key). */
async function once(key: string): Promise<boolean> {
  try {
    await db.sentNotification.create({ data: { key, kind: "club-invite" } });
    return true;
  } catch {
    return false;
  }
}

async function guestNameFor(userId: string, lang: Lang): Promise<string> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { name: true } });
  return guestDisplayName(user?.name) ?? inviteCopy(lang).notice_someone;
}

async function lastGameDay(inv: { matchId: string | null }, lang: Lang): Promise<string | null> {
  if (!inv.matchId) return null;
  const m = await db.match.findUnique({ where: { id: inv.matchId }, select: { date: true } });
  return m ? dayLabel(lang, m.date) : null;
}

async function tellClubWantsJoin(inv: InvitationRow, now: Date, env: Env): Promise<void> {
  const club = await clubOf(inv.orgId);
  if (!club || !(await once(`club-invite:${inv.id}:wants-join`))) return;
  const c = inviteCopy(club.language);
  const name = await guestNameFor(inv.userId, club.language);
  const day = (await lastGameDay(inv, club.language)) ?? "";
  const noLink = (await loadLinkSource(inv.orgId, env)).kind === "none";
  await sendAdminNotice({
    orgId: inv.orgId,
    now,
    nextPath: GUEST_HISTORY_PATH,
    excludeUserId: inv.userId,
    // In the admin group the notice is a question the safe-YES rule answers
    // (L10): logged with its ask ref, so a YES that quotes it, or comes
    // next, is about this invitation and nothing else. Logged when the post
    // is CLAIMED, not now (review of 2c0fab5a, 1): a notice held through
    // quiet hours or a mute has asked nothing yet, so an unrelated YES
    // meanwhile cannot answer it.
    hqAskRef: joinRequestRef(inv.id),
    text: (link, audience) => {
      // In the admin group a YES there sends the link (L10); by DM the
      // answer is the card's button, as before.
      const args = { name, day, link: link || appUrl(GUEST_HISTORY_PATH) };
      const lines = [audience === "group" ? c.notice_wants_join_hq(args) : c.notice_wants_join(args)];
      if (noLink) lines.push(c.notice_no_link({ link: appUrl(INVITE_LINK_SETTINGS_PATH) }));
      return lines.join("\n\n");
    },
  });
}

async function tellClubNoLink(inv: { id: string; orgId: string; userId: string; origin?: string | null }, now: Date, why: "no-link" | "link-failed"): Promise<void> {
  // GUEST: both said yes and there is no link to send: the organisers get
  // his number to add him, and he hears it was passed on.
  if (isGuestInviteOrigin(inv.origin)) {
    await handOverToOrganisers(inv, now);
    return;
  }
  const club = await clubOf(inv.orgId);
  if (!club || !(await once(`club-invite:${inv.id}:${why}`))) return;
  const c = inviteCopy(club.language);
  const name = await guestNameFor(inv.userId, club.language);
  await sendAdminNotice({
    orgId: inv.orgId,
    now,
    nextPath: INVITE_LINK_SETTINGS_PATH,
    excludeUserId: inv.userId,
    text: (link) => {
      const to = link || appUrl(INVITE_LINK_SETTINGS_PATH);
      return why === "link-failed" ? c.notice_link_failed({ name, link: to }) : c.notice_no_link({ link: to });
    },
  });
}

async function tellGuestClosed(inv: InvitationRow): Promise<void> {
  if (await consentWithdrawn(inv.userId)) return;
  const [phone, club, lang] = await Promise.all([phoneOf(inv.userId), clubOf(inv.orgId), guestLanguage(inv.userId, inv.orgId)]);
  if (!phone || !club) return;
  await queuePlatformDm({ phone, purpose: "club-invite-closed", refId: inv.id, text: inviteCopy(lang).closed_dm({ club: club.name }), sendAfter: null });
}

// ── Taking a link back (review M2) and a withdrawn consent (M3) ────────

/**
 * The club removed or replaced its pasted link: every link DM not handed to
 * the Pi yet is cancelled, and its invitation's `linkSentAt` cleared, so
 * the next delivery (now, with a new link; or the sweep, once there is a
 * source again) sends the CURRENT link. A DM already on its way is left.
 */
export async function retractUnsentLinks(orgId: string, now: Date = new Date()): Promise<number> {
  const sent = await db.clubInvitation.findMany({ where: { orgId, status: "accepted", linkSentAt: { not: null } }, select: { id: true } });
  if (sent.length === 0) return 0;
  const queued = await db.platformJob.findMany({
    where: { kind: "dm", purpose: "club-invite-link", status: "queued", refId: { in: sent.map((i) => i.id) } },
    select: { refId: true },
  });
  const refIds = [...new Set(queued.map((q) => q.refId).filter((r): r is string => !!r))];
  if (refIds.length === 0) return 0;
  await cancelQueuedPlatformDms({ purposes: ["club-invite-link"], refIds, reason: "the club changed its group link", now });
  const still = await db.platformJob.findMany({ where: { purpose: "club-invite-link", refId: { in: refIds }, status: { in: ["claimed", "sent", "unconfirmed"] } }, select: { refId: true } });
  const gone = refIds.filter((r) => !still.some((x) => x.refId === r));
  if (gone.length > 0) await db.clubInvitation.updateMany({ where: { id: { in: gone }, status: "accepted" }, data: { linkSentAt: null } });
  return gone.length;
}

/**
 * He stopped or deleted his pool profile (decision L8.14): a withdrawal of
 * consent. His open invitations, and approved ones whose link has not gone,
 * are withdrawn with no message; every invitation DM to him not handed to
 * the Pi yet is cancelled.
 */
export async function withdrawInvitationsForConsent(userId: string, now: Date = new Date()): Promise<number> {
  const rows = await db.clubInvitation.findMany({ where: { userId, status: { in: ["open", "accepted"] } }, select: { id: true } });
  if (rows.length === 0) return 0;
  await cancelQueuedPlatformDms({
    purposes: ["club-invite-ask", "club-invite-reminder", "club-invite-link", "club-invite-closed"],
    refIds: rows.map((r) => r.id),
    reason: "he withdrew his consent",
    now,
  });
  const unsent = await db.platformJob.findMany({ where: { purpose: "club-invite-link", refId: { in: rows.map((r) => r.id) }, status: { in: ["claimed", "sent", "unconfirmed"] } }, select: { refId: true } });
  const delivered = new Set(unsent.map((u) => u.refId));
  const { count } = await db.clubInvitation.updateMany({
    where: { id: { in: rows.map((r) => r.id).filter((id) => !delivered.has(id)) }, status: { in: ["open", "accepted"] } },
    data: { status: "withdrawn", closedAt: now },
  });
  return count;
}

// ── He joined the group ────────────────────────────────────────────────

/**
 * He is in the club's WhatsApp group: the group-join event (an organiser's
 * add or the invite link alike) or the participant sweep saw him there.
 *
 * A GUEST WHO JOINS IS A MEMBER, HOWEVER HE GOT IN (Sutton FC, 8 Dec 2026).
 * Until then only a guest with an accepted invitation was adopted; Sidney,
 * a partner guest from Monday night vets whom the organiser added by hand
 * (no invitation), stayed a guest row after joining. Now every guest row is
 * made ordinary, by `keepGuestAsMember` (the one writer of that change): it
 * clears only the guest marks, so his seed, his Elo and every game and
 * rating the club holds stay his. The partner club is not touched (his
 * membership there, the GuestPlace of his guest game).
 *
 * Then any invitation of this club still waiting is closed: see
 * `closeInvitationsOnJoin`. A failure there is logged and never undoes the
 * adoption. True when a guest row was made ordinary.
 */
export async function adoptGuestWhoJoined(orgId: string, userId: string, now: Date = new Date()): Promise<boolean> {
  const adopted = await keepGuestAsMember(orgId, userId);
  try {
    await closeInvitationsOnJoin(orgId, userId, now);
  } catch (err) {
    console.error(`[club-invite] org ${orgId}: closing ${userId}'s invitations on his join failed:`, err instanceof Error ? err.message : "failed");
  }
  return adopted;
}

/**
 * He joined: an invitation of this club that could still message him is
 * closed, with no message to anyone, the way a withdrawn consent closes
 * them (`withdrawInvitationsForConsent`). Read: every open invitation, and
 * every approved one not handed to the organisers. First every DM of
 * theirs not handed to the Pi yet is cancelled (the question, the link,
 * a closing DM, a reply to his words). Then an open one is withdrawn, and
 * an approved one too unless its link is already on its way or delivered
 * (claimed, sent or unconfirmed): that one is the record of how he got
 * in and is left. "withdrawn" is the silent close the status CHECK allows
 * (there is no "joined" status). A handed-over invitation never gets a
 * link and is left as it is. The number closed.
 */
export async function closeInvitationsOnJoin(orgId: string, userId: string, now: Date = new Date()): Promise<number> {
  const rows = await db.clubInvitation.findMany({
    where: { orgId, userId, OR: [{ status: "open" }, { status: "accepted", handedOverAt: null }] },
    select: { id: true, status: true },
  });
  if (rows.length === 0) return 0;
  await cancelQueuedPlatformDms({
    purposes: ["club-invite-ask", "club-invite-reminder", "club-invite-link", "club-invite-closed", "club-invite-reply"],
    refIds: rows.map((r) => r.id),
    reason: "he joined the club's group",
    now,
  });
  const open = rows.filter((r) => r.status === "open").map((r) => r.id);
  const approved = rows.filter((r) => r.status === "accepted").map((r) => r.id);
  // Read after the cancel, so a link DM just cancelled does not count.
  const delivered = new Set(
    approved.length > 0
      ? (
          await db.platformJob.findMany({
            where: { purpose: "club-invite-link", refId: { in: approved }, status: { in: ["claimed", "sent", "unconfirmed"] } },
            select: { refId: true },
          })
        ).map((j) => j.refId)
      : [],
  );
  const undelivered = approved.filter((id) => !delivered.has(id));
  let n = 0;
  if (open.length > 0) n += (await db.clubInvitation.updateMany({ where: { id: { in: open }, status: "open" }, data: { status: "withdrawn", closedAt: now } })).count;
  if (undelivered.length > 0) {
    n += (await db.clubInvitation.updateMany({ where: { id: { in: undelivered }, status: "accepted", handedOverAt: null }, data: { status: "withdrawn" } })).count;
  }
  if (n > 0) console.log(`[club-invite] org ${orgId}: ${n} invitation(s) of ${userId} closed, he joined the group`);
  return n;
}

// ── The sweep ──────────────────────────────────────────────────────────

export interface ClubInviteSweep {
  asked: number;
  /** Reminders queued to players who have not answered (T562). */
  reminded: number;
  expired: number;
  codesTimedOut: number;
}

/** Every platform poll. Never throws past one step: each part is its own try. */
export async function sweepClubInvitations(now: Date, env: Env): Promise<ClubInviteSweep> {
  const out: ClubInviteSweep = { asked: 0, reminded: 0, expired: 0, codesTimedOut: 0 };
  // The platform switch off: no new question, no link (held, not closed).
  const poolOn = isPoolOffersEnabled(env);
  const guestOn = isGuestGroupInviteEnabled(env);
  try {
    if (poolOn) out.asked = await askAfterGames(now);
  } catch (err) {
    console.error("[club-invite] after-game questions failed; the next poll tries again:", err instanceof Error ? err.message : "failed");
  }
  try {
    if (poolOn) out.reminded = await remindUnanswered(now);
  } catch (err) {
    console.error("[club-invite] reminders failed; the next poll tries again:", err instanceof Error ? err.message : "failed");
  }
  try {
    const silent = (await db.clubInvitation.findMany({
      where: { status: "open", clubYesAt: null, playerYesAt: { lte: clubSilentBefore(now) } },
      select: INVITATION_SELECT,
      take: 50,
    })) as InvitationRow[];
    for (const inv of silent) if ((await step(inv, { kind: "club-silent", at: now }, now, env)).ok) out.expired++;
  } catch (err) {
    console.error("[club-invite] expiring unanswered invitations failed:", err instanceof Error ? err.message : "failed");
  }
  try {
    if (poolOn || guestOn) await retryWaitingLinks(now, env, { poolOn, guestOn });
  } catch (err) {
    console.error("[club-invite] retrying approved invitations failed:", err instanceof Error ? err.message : "failed");
  }
  try {
    const stale = await db.platformJob.findMany({
      where: { kind: "invite-code", status: { in: ["queued", "claimed"] }, createdAt: { lt: new Date(now.getTime() - INVITE_CODE_STALE_MS) } },
      select: { id: true, refId: true },
      take: 20,
    });
    for (const j of stale) {
      const { count } = await db.platformJob.updateMany({
        where: { id: j.id, status: { in: ["queued", "claimed"] } },
        data: { status: "failed", failedAt: now, failReason: "no report from the Pi in time" },
      });
      if (count === 1 && j.refId) {
        out.codesTimedOut++;
        await inviteCodeFailed(j.refId, now);
      }
    }
  } catch (err) {
    console.error("[club-invite] timing out invite code jobs failed:", err instanceof Error ? err.message : "failed");
  }
  return out;
}

/**
 * Approved invitations still waiting for a link (review M1): whenever the
 * club has a source now, the link goes. The Pi is not asked again while a
 * job is outstanding, nor for a while after it failed (a job refused at
 * dispatch included, review L1): then the pasted link, or the organisers'
 * one notice.
 */
async function retryWaitingLinks(now: Date, env: Env, on: { poolOn: boolean; guestOn: boolean }): Promise<void> {
  // Two queries, each its own 20 (review of 2c0fab5a, 2): the pool's
  // exactly as before, never crowded out by guests' rows; and a guest's
  // approved invitation, in any club, on its own switch, leaving out the
  // ones handed over to the organisers (they never get a link, so they
  // would sit at the front of the queue for good).
  const select = { id: true, orgId: true, origin: true } as const;
  const waiting = [
    ...(on.poolOn
      ? await db.clubInvitation.findMany({
          where: { status: "accepted", linkSentAt: null, org: { featurePlayerPool: true }, NOT: { origin: GUEST_INVITE_ORIGIN } },
          select,
          orderBy: { closedAt: "asc" },
          take: 20,
        })
      : []),
    ...(on.guestOn
      ? await db.clubInvitation.findMany({
          where: { status: "accepted", linkSentAt: null, origin: GUEST_INVITE_ORIGIN, handedOverAt: null },
          select,
          orderBy: { closedAt: "asc" },
          take: 20,
        })
      : []),
  ];
  const sources = new Map<string, InviteLinkSource>();
  for (const w of waiting) {
    if (!sources.has(w.orgId)) sources.set(w.orgId, await loadLinkSource(w.orgId, env));
    // No link source: the pool's waits for one; a guest's is handed over
    // (its hand-over could not go out before: no admin channel then).
    if (sources.get(w.orgId)!.kind === "none") {
      if (isGuestInviteOrigin(w.origin)) await deliverInviteLink(w.id, now, env);
      continue;
    }
    const last = await db.platformJob.findFirst({ where: { kind: "invite-code", refId: w.id }, orderBy: { createdAt: "desc" }, select: { status: true, failedAt: true } });
    if (last && (last.status === "queued" || last.status === "claimed")) continue;
    const failedLately = last?.status === "failed" && !!last.failedAt && now.getTime() - last.failedAt.getTime() < INVITE_CODE_RETRY_MS;
    await deliverInviteLink(w.id, now, env, { skipBot: failedLately });
  }
}

/** The after-game question to every guest due one now. */
async function askAfterGames(now: Date): Promise<number> {
  const range = afterGameKickoffRange(now);
  const recent = await db.match.findMany({
    where: { date: { gte: range.from, lte: range.to }, status: { not: "CANCELLED" }, activity: { org: { featurePlayerPool: true } } },
    select: { id: true, date: true, status: true, activity: { select: { orgId: true, matchDurationMins: true, org: { select: QUIET_HOURS_SELECT } } } },
    take: 200,
  });
  if (recent.length === 0) return 0;
  const matchIds = recent.map((m) => m.id);
  const [memberships, places] = await Promise.all([
    // The clubs' guest rows, filtered to these matches below (a guest row
    // is written only by partner-guest.ts; this reads them).
    // POOL guests only (review M4): a partner club's player is recruited
    // only by a deliberate Invite to club, never automatically.
    db.membership.findMany({ where: { ...GUEST_MEMBER_WHERE, guestVia: "pool", orgId: { in: [...new Set(recent.map((m) => m.activity.orgId))] } }, select: { userId: true, orgId: true, guestMatchId: true } }),
    db.guestPlace.findMany({ where: { matchId: { in: matchIds }, source: "pool" }, select: { userId: true, orgId: true, matchId: true } }),
  ]);
  const pairs = new Map<string, { orgId: string; userId: string; matchId: string }>();
  const wanted = new Set(matchIds);
  for (const m of memberships.filter((x) => x.guestMatchId && wanted.has(x.guestMatchId))) pairs.set(`${m.orgId}:${m.userId}:${m.guestMatchId}`, { orgId: m.orgId, userId: m.userId, matchId: m.guestMatchId! });
  for (const p of places) pairs.set(`${p.orgId}:${p.userId}:${p.matchId}`, { orgId: p.orgId, userId: p.userId, matchId: p.matchId });
  if (pairs.size === 0) return 0;

  const matchOf = new Map(recent.map((m) => [m.id, m]));
  const existing = await db.clubInvitation.findMany({
    where: { OR: [...pairs.values()].map((p) => ({ orgId: p.orgId, userId: p.userId })) },
    select: { orgId: true, userId: true, status: true, origin: true, matchId: true },
  });
  // Withdrawn because the game was marked as not played (review of #437, 6):
  // not "asked before". Its match carries the not-played record.
  const withdrawnFor = [...new Set(existing.filter((i) => i.status === "withdrawn" && i.matchId).map((i) => i.matchId!))];
  const notPlayed = new Set(
    withdrawnFor.length
      ? (await db.sentNotification.findMany({ where: { key: { in: withdrawnFor.map(notPlayedKey) } }, select: { matchId: true } })).map((r) => r.matchId!)
      : [],
  );
  const asked = new Set(existing.filter((i) => blocksAfterGameAsk(i, notPlayed)).map((i) => `${i.orgId}:${i.userId}`));

  let n = 0;
  const byOrg = new Map<string, Array<{ userId: string; matchId: string }>>();
  for (const p of pairs.values()) {
    const m = matchOf.get(p.matchId);
    if (!m || m.activity.orgId !== p.orgId) continue;
    // Asked before: skipped before anything else is read (review L4).
    if (asked.has(`${p.orgId}:${p.userId}`)) continue;
    byOrg.set(p.orgId, [...(byOrg.get(p.orgId) ?? []), p]);
  }
  for (const [orgId, list] of byOrg) {
    const facts = await loadGuestFacts(orgId, { userIds: [...new Set(list.map((l) => l.userId))], now });
    const people = new Map(facts.people.map((p) => [p.userId, p]));
    for (const { userId, matchId } of list) {
      const game = facts.games.find((g) => g.userId === userId && g.match.matchId === matchId && g.orgId === orgId);
      const person = people.get(userId);
      const m = matchOf.get(matchId)!;
      const phone = await phoneOf(userId);
      const due = afterGameAskDue({
        match: { kickoff: m.date, durationMins: m.activity.matchDurationMins, status: m.status },
        // Not waiting for the 24-hour no-show window (Kemal, 8 Dec 2026).
        result: game ? invitationResult(game, now) : null,
        inGroup: person ? (person.inGroup ?? person.member) : false,
        pool: person?.pool ?? "none",
        hasPhone: !!phone,
        askedBefore: asked.has(`${orgId}:${userId}`),
        blocked: person?.clubBlocked === true,
        // Due inside the club's quiet hours: the next poll after they end asks.
        quiet: quietHoursOf(m.activity.org),
        now,
      });
      if (!due.due || !phone) continue;
      if (await askOne({ orgId, userId, matchId, kickoff: m.date, phone, now })) {
        asked.add(`${orgId}:${userId}`);
        n++;
      }
    }
  }
  return n;
}

async function askOne(a: { orgId: string; userId: string; matchId: string; kickoff: Date; phone: string; now: Date }): Promise<boolean> {
  const club = await clubOf(a.orgId);
  if (!club) return false;
  const lang = await guestLanguage(a.userId, a.orgId);
  const link = await buildPoolInvitationsLink(a.userId);
  try {
    await db.$transaction(async (tx) => {
      const inv = await tx.clubInvitation.create({ data: { orgId: a.orgId, userId: a.userId, matchId: a.matchId, origin: "after-game", createdAt: a.now }, select: { id: true } });
      await queuePlatformDm({
        phone: a.phone,
        purpose: "club-invite-ask",
        refId: inv.id,
        text: inviteCopy(lang).ask_after_game({ club: club.name, day: dayLabel(lang, a.kickoff), link }),
        sendAfter: null,
        client: tx as unknown as PlatformDmClient,
      });
    });
    return true;
  } catch (err) {
    if ((err as { code?: string })?.code !== "P2002") console.error(`[club-invite] asking ${a.userId} after a game failed:`, err instanceof Error ? err.message : "failed");
    return false;
  }
}

// ── The reminder (T562) ────────────────────────────────────────────────

/**
 * THE DAILY REMINDER (T562, Kemal 9 Dec 2026). A player asked to join a
 * club's group (the pool's after-game question, or the organiser's Invite
 * to club) who has not answered gets a reminder every 24 hours from the
 * moment the ask went (its PlatformJob's `sentAt`), at most 7, then
 * nothing. The rule is `inviteReminderDue`; this reads its facts and queues.
 *
 * Each reminder is CLAIMED by a compare-and-set on `remindersSent` in the
 * same transaction as its DM, so two sweeps at once queue it once. A DM
 * the queue refuses (his number no longer known) still uses the reminder
 * up, so it is not tried again on every poll. Every queued reminder is
 * cancelled with the invitation's other DMs when it is withdrawn, when he
 * joins the group, when he withdraws his consent and when its game turns
 * out not to have been played; on its own when he answers or the
 * invitation closes (`step`) and when he pauses (`cancelQueuedReminders`).
 *
 * CHEAP WHEN NOTHING IS DUE: the candidates (SQL already leaves out rows
 * reminded in the last 23 hours or asked under 24 hours ago) and their asks'
 * sent times are read, then the timing gate runs; only for rows passing it
 * are phones, his own blocks and the club's facts read. At most one
 * reminder per player per poll, and none from a club he blocked.
 */
async function remindUnanswered(now: Date): Promise<number> {
  const HOUR = 3600_000;
  const rows = await db.clubInvitation.findMany({
    // Only rows that could be due now (the ask is never sent before the row
    // is created, and the gap since the last reminder is checked here
    // too), so rows waiting for later never crowd out due ones.
    where: {
      status: "open",
      playerYesAt: null,
      origin: { in: [...REMINDED_ORIGINS] },
      remindersSent: { lt: INVITE_REMINDER_RULES.max },
      createdAt: { gte: inviteReminderAskedSince(now), lte: new Date(now.getTime() - INVITE_REMINDER_RULES.everyHours * HOUR) },
      OR: [{ lastRemindedAt: null }, { lastRemindedAt: { lte: new Date(now.getTime() - INVITE_REMINDER_RULES.minGapHours * HOUR) } }],
      org: { featurePlayerPool: true },
    },
    select: {
      id: true,
      orgId: true,
      userId: true,
      origin: true,
      status: true,
      playerYesAt: true,
      remindersSent: true,
      lastRemindedAt: true,
      org: { select: { name: true, ...QUIET_HOURS_SELECT } },
    },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  if (rows.length === 0) return 0;
  const asks = await db.platformJob.findMany({
    where: { purpose: "club-invite-ask", refId: { in: rows.map((r) => r.id) }, sentAt: { not: null } },
    select: { refId: true, sentAt: true },
  });
  const askSentAt = new Map<string, Date>();
  for (const a of asks) {
    if (!a.refId || !a.sentAt) continue;
    const seen = askSentAt.get(a.refId);
    if (!seen || a.sentAt < seen) askSentAt.set(a.refId, a.sentAt);
  }

  // The timing gate first, on the invitation's own facts: nothing about a
  // player is read unless one of his reminders is due now.
  const timely = rows.filter(
    (r) =>
      inviteReminderTimingDue({
        askSentAt: askSentAt.get(r.id) ?? null,
        remindersSent: r.remindersSent,
        lastRemindedAt: r.lastRemindedAt,
        quiet: quietHoursOf(r.org),
        now,
      }).due,
  );
  if (timely.length === 0) return 0;

  const userIds = [...new Set(timely.map((r) => r.userId))];
  const [users, playerBlocks] = await Promise.all([
    db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, phoneNumber: true } }),
    // A club HE blocked (slice L7): nothing more from it, reminders included.
    db.poolBlock.findMany({ where: { by: "player", OR: timely.map((r) => ({ orgId: r.orgId, userId: r.userId })) }, select: { orgId: true, userId: true } }),
  ]);
  const phoneOfUser = new Map(users.map((u) => [u.id, u.phoneNumber]));
  const heBlocked = new Set(playerBlocks.map((b) => `${b.orgId}:${b.userId}`));

  let n = 0;
  // One reminder per player per poll: two clubs' never land together.
  const remindedNow = new Set<string>();
  const byOrg = new Map<string, typeof rows>();
  for (const r of timely) byOrg.set(r.orgId, [...(byOrg.get(r.orgId) ?? []), r]);
  for (const [orgId, list] of byOrg) {
    const facts = await loadGuestFacts(orgId, { userIds: [...new Set(list.map((r) => r.userId))], now });
    const people = new Map(facts.people.map((p) => [p.userId, p]));
    for (const inv of list) {
      if (remindedNow.has(inv.userId) || heBlocked.has(`${orgId}:${inv.userId}`)) continue;
      const person = people.get(inv.userId);
      if (!person) continue;
      const phone = phoneOfUser.get(inv.userId) ?? null;
      const due = inviteReminderDue({
        origin: inv.origin,
        status: inv.status,
        playerYesAt: inv.playerYesAt,
        askSentAt: askSentAt.get(inv.id) ?? null,
        remindersSent: inv.remindersSent,
        lastRemindedAt: inv.lastRemindedAt,
        inGroup: person.inGroup ?? false,
        pool: person.pool,
        blocked: person.clubBlocked === true,
        hasPhone: !!phone,
        quiet: quietHoursOf(inv.org),
        now,
      });
      if (!due.due || !phone) continue;
      try {
        if (await remindOne(inv, inv.org.name, phone, now)) {
          n++;
          remindedNow.add(inv.userId);
        }
      } catch (err) {
        console.error(`[club-invite] reminding ${inv.userId} (invitation ${inv.id}) failed:`, err instanceof Error ? err.message : "failed");
      }
    }
  }
  return n;
}

/** He paused: every reminder still queued for his open invitations is
 *  taken back (the sweep sends no new one while he is paused). */
export async function cancelQueuedReminders(userId: string, reason: string, now: Date = new Date()): Promise<void> {
  const open = await db.clubInvitation.findMany({ where: { userId, status: "open" }, select: { id: true } });
  if (open.length === 0) return;
  await cancelQueuedPlatformDms({ purposes: ["club-invite-reminder"], refIds: open.map((r) => r.id), reason, now });
}

async function remindOne(
  inv: { id: string; orgId: string; userId: string; origin: string; remindersSent: number },
  club: string,
  phone: string,
  now: Date,
): Promise<boolean> {
  const lang = await guestLanguage(inv.userId, inv.orgId);
  const link = await buildPoolInvitationsLink(inv.userId);
  const copy = inviteCopy(lang);
  const text = inv.origin === "organiser" ? copy.remind_organiser({ club, link }) : copy.remind_after_game({ club, link });
  return db.$transaction(async (tx) => {
    const claimed = await tx.clubInvitation.updateMany({
      where: { id: inv.id, status: "open", playerYesAt: null, remindersSent: inv.remindersSent },
      data: { remindersSent: { increment: 1 }, lastRemindedAt: now },
    });
    if (claimed.count !== 1) return false;
    try {
      await queuePlatformDm({ phone, purpose: "club-invite-reminder", refId: inv.id, text, sendAfter: null, client: tx as unknown as PlatformDmClient });
    } catch (err) {
      // Refused before anything was written: the reminder is used up, not retried every poll.
      if ((err as { name?: string })?.name === "PlatformDmRefused") {
        console.warn(`[club-invite] reminder ${inv.remindersSent + 1} for invitation ${inv.id} refused:`, (err as Error).message);
        return false;
      }
      throw err;
    }
    return true;
  });
}
