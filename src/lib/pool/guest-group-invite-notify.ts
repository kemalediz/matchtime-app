/**
 * BRINGING A GUEST WHO PLAYED INTO THE CLUB'S GROUP: WHO IS TOLD WHAT
 * (Kemal, 8 Dec 2026). Thin I/O for the three messages that differ from the
 * pool's joining flow (rules: `guest-group-invite-rules.ts`):
 *
 *   tellClubGuestWantsJoin   his yes: the organisers are asked, in the
 *                            club's admin channel (`sendAdminNotice`). In
 *                            the admin group it is logged as MatchTime's
 *                            question (`join-request:<invitation>`) when
 *                            the post is CLAIMED, not when queued (review
 *                            of 2c0fab5a, 1: a post held overnight or
 *                            through a mute asks nothing yet), so an
 *                            organiser's tagged YES is the club's yes
 *                            through the existing safe-YES rule and HQ
 *                            pipeline (`pool-ask-words.ts`). By DM each
 *                            copy is tagged `guest-join:<invitation>`, so
 *                            a reply in words answers it
 *                            (`guest-invite-reply.ts`). Never his number.
 *   handOverToOrganisers     both said yes and MatchTime cannot get the
 *                            group's link (it is not an admin of the group,
 *                            no link was pasted, or the Pi's read failed):
 *                            the organisers get his name and number to add
 *                            him, and he is told it was passed on. Only on
 *                            an ACCEPTED row (compare-and-set on
 *                            `handedOverAt`), only while his consent stands,
 *                            and only once the notice really went out: with
 *                            no admin channel, or a failure, the claim is
 *                            taken back and he hears nothing.
 *   guestLanguageFor         his language: his pool profile's, else his
 *                            home club's (a partner guest), else this club's.
 *
 * Each notice goes once (the "wants to join" by `SentNotification` key, the
 * hand-over by `handedOverAt`). Imported by
 * `club-invitation.ts`; imports nothing of it, so there is no cycle.
 */
import { db } from "../db";
import { appUrl } from "../app-url";
import { sendAdminNotice } from "../admin-channel";
import { joinRequestRef } from "../admin-group-pool-refs";
import { dayLabel } from "../i18n/dates";
import { guestGroupInviteCopy } from "../i18n/guest-group-invite";
import { inviteCopy } from "../i18n/pool-invite";
import { normaliseLang, type Lang } from "../i18n/lang";
import { partnerHomeClubOf } from "../guest-membership";
import { queuePlatformDm } from "../platform-jobs";
import { messageHoursSendAfter, quietHoursOf, QUIET_HOURS_SELECT } from "../message-hours";
import { guestJoinAboutKey } from "./guest-group-invite-rules";
import { guestDisplayName } from "./guest-report";
import { consentWithdrawn } from "./invitation-consent";

/** Where the organisers answer (the guest card), as `club-invitation.ts`'s
 *  GUEST_HISTORY_PATH (kept here so this file imports nothing of it). */
const GUEST_HISTORY_PATH = "/admin/guests?tab=history";

type Inv = { id: string; orgId: string; userId: string; matchId?: string | null };

async function once(key: string): Promise<boolean> {
  try {
    await db.sentNotification.create({ data: { key, kind: "club-invite" } });
    return true;
  } catch {
    return false;
  }
}

async function clubOf(orgId: string): Promise<{ name: string; language: Lang } | null> {
  const o = await db.organisation.findUnique({ where: { id: orgId }, select: { name: true, language: true } });
  return o ? { name: o.name, language: normaliseLang(o.language) } : null;
}

export async function guestLanguageFor(userId: string, orgId: string): Promise<Lang> {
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

/** His home club's name (a partner guest), else null. */
async function homeClubName(userId: string, orgId: string): Promise<string | null> {
  const m = await db.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: { guestFromOrgId: true } });
  const homeId = partnerHomeClubOf(m);
  if (!homeId) return null;
  return (await db.organisation.findUnique({ where: { id: homeId }, select: { name: true } }))?.name ?? null;
}

export async function tellClubGuestWantsJoin(inv: Inv, now: Date): Promise<void> {
  const club = await clubOf(inv.orgId);
  // The same key as the pool's notice: one "wants to join" per invitation.
  if (!club || !(await once(`club-invite:${inv.id}:wants-join`))) return;
  const c = guestGroupInviteCopy(club.language);
  const [user, from, match] = await Promise.all([
    db.user.findUnique({ where: { id: inv.userId }, select: { name: true } }),
    homeClubName(inv.userId, inv.orgId),
    inv.matchId ? db.match.findUnique({ where: { id: inv.matchId }, select: { date: true } }) : null,
  ]);
  const name = guestDisplayName(user?.name) ?? inviteCopy(club.language).notice_someone;
  const day = match ? dayLabel(club.language, match.date) : "";
  await sendAdminNotice({
    orgId: inv.orgId,
    now,
    nextPath: GUEST_HISTORY_PATH,
    excludeUserId: inv.userId,
    // Posted in the admin group, logged as MatchTime's question when claimed.
    hqAskRef: joinRequestRef(inv.id),
    // Each DM copy names its invitation, so an organiser's reply in words
    // finds it by the message (`guest-invite-reply.ts`, Kemal 8 Dec 2026).
    aboutKey: guestJoinAboutKey(inv.id),
    text: (link, audience) => {
      const args = { name, from, day, link: link || appUrl(GUEST_HISTORY_PATH) };
      return audience === "group" ? c.wants_join_hq(args) : c.wants_join_dm(args);
    },
  });
}

/** Was this invitation handed over to the organisers (his number sent)?
 *  Then no link follows later: they are adding him. */
export async function handedOver(invitationId: string): Promise<boolean> {
  return !!(await db.clubInvitation.findUnique({ where: { id: invitationId }, select: { handedOverAt: true } }))?.handedOverAt;
}

/**
 * Both said yes and there is no link to send: his number to the organisers,
 * and one line to him. Once per invitation, on an accepted row only. True
 * when it went out (the notice was queued, his line too).
 */
export async function handOverToOrganisers(inv: Inv, now: Date): Promise<boolean> {
  const [user, club, quiet] = await Promise.all([
    db.user.findUnique({ where: { id: inv.userId }, select: { name: true, phoneNumber: true } }),
    clubOf(inv.orgId),
    db.organisation.findUnique({ where: { id: inv.orgId }, select: QUIET_HOURS_SELECT }),
  ]);
  if (!user?.phoneNumber || !club) return false;
  // He withdrew his consent (a stopped profile, or a deleted one after
  // coming through the pool): his number goes nowhere.
  if (await consentWithdrawn(inv.userId)) return false;
  // The claim: accepted (both yeses), no link sent, not handed over yet.
  const { count } = await db.clubInvitation.updateMany({
    where: { id: inv.id, status: "accepted", linkSentAt: null, handedOverAt: null },
    data: { handedOverAt: now },
  });
  if (count !== 1) return false;
  const release = () => db.clubInvitation.updateMany({ where: { id: inv.id, handedOverAt: now }, data: { handedOverAt: null } });
  const name = guestDisplayName(user.name) ?? inviteCopy(club.language).notice_someone;
  const phone = user.phoneNumber;
  let sent: Awaited<ReturnType<typeof sendAdminNotice>>;
  try {
    sent = await sendAdminNotice({
      orgId: inv.orgId,
      now,
      nextPath: GUEST_HISTORY_PATH,
      excludeUserId: inv.userId,
      text: () => guestGroupInviteCopy(club.language).hand_over_notice({ name, phone }),
    });
  } catch (err) {
    await release();
    throw err;
  }
  // Nobody to tell (no admin channel): nothing was passed on, so he is not
  // told it was. The claim is taken back for a later try.
  if (!sent || sent.channel === "none" || sent.queued < 1) {
    await release();
    return false;
  }
  const lang = await guestLanguageFor(inv.userId, inv.orgId);
  await queuePlatformDm({
    phone,
    purpose: "club-invite-passed",
    refId: inv.id,
    text: guestGroupInviteCopy(lang).passed_on_dm({ club: club.name }),
    // An organiser's late-night yes: his line waits for the club's morning.
    sendAfter: messageHoursSendAfter(now, quietHoursOf(quiet)),
  });
  return true;
}
