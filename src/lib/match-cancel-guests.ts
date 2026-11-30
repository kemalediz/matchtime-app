/**
 * A CANCELLED MATCH TELLS ITS GUESTS, AND TELLS THEM AGAIN IF IT IS PUT
 * BACK ON (incident of 30 Nov 2026, Monday night vets: a Sutton FC guest
 * holding a place was never told the game was off, because the only notice
 * was the vets' players' group post and he is not in that group).
 *
 * `tellGuestsGameOff` is called by the cancel core (`match-cancel.ts`
 * `cancelMatchById`, every door: the web page, HQ, the players' group, the
 * call-off offer) right after the group post, and by the web's bulk cancel
 * (`app/actions/block-bookings.ts`), for a game still to come. Who is told
 * and by which route is `match-cancel-guests-rules.ts`.
 *
 * Each person told is recorded by a claim (`gameOffKey`, shared with the
 * partner sweep's stand-down), so nobody gets two messages:
 *
 *   home-club route   the claim and the BotJob are written in ONE
 *                     transaction: both or neither
 *   platform route    claimed, then queued; a queue that throws takes the
 *                     claim back, so a later try can tell him
 *
 * `tellGuestsGameBackOn` is called when the game is put back on and is
 * still to come (`restoreMatchById`, the web's bulk restore): everyone
 * holding a claim hears it is back on, by the same route and language, in
 * words that say whether his place survived; the claims are cleared, so a
 * later cancel tells him again. Neither function ever throws.
 */
import { db } from "./db";
import { dayCommaTimeLabel } from "./i18n/dates";
import { normaliseLang, type Lang } from "./i18n/lang";
import { t } from "./i18n/t";
import { isGuestMembership } from "./guest-membership";
import { queuePlatformDm } from "./platform-jobs";
import { gameOffRecipients, holdsAPlace, type GameOffRoute } from "./match-cancel-guests-rules";
import { GAME_OFF_KIND, gameOffKey } from "./match-cancel-keys";

const claimData = (matchId: string, userId: string) => ({ key: gameOffKey(matchId, userId), kind: GAME_OFF_KIND, matchId, targetUser: userId });

/**
 * The one "your game is off" DM from a club's own number, with its claim,
 * in one transaction. False when he was already claimed (told, or being
 * told) or the write failed: nothing is left behind either way. Used by the
 * cancel core and the partner sweep's stand-down.
 */
export async function queueHomeClubGameOffDm(a: { matchId: string; userId: string; orgId: string; phone: string; text: string }): Promise<boolean> {
  try {
    await db.$transaction(async (tx) => {
      await tx.sentNotification.create({ data: claimData(a.matchId, a.userId) });
      await tx.botJob.create({ data: { orgId: a.orgId, kind: "dm", phone: a.phone.replace(/^\+/, ""), text: a.text } });
    });
    return true;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code !== "P2002") console.error(`[match-cancel] ${a.matchId}: guest ${a.userId} not told:`, err instanceof Error ? err.message : "failed");
    return false;
  }
}

/** Platform purpose: a member's friend has his own, as the organisers'
 *  removal notice (`pool/removal.ts`). */
const platformPurpose = (friendLinkId: string | null | undefined) => (friendLinkId ? "friend-removed" : "pool-removed");

export async function tellGuestsGameOff(matchId: string, now: Date = new Date()): Promise<{ told: number }> {
  let told = 0;
  try {
    const places = await db.guestPlace.findMany({
      where: { matchId, result: "booked" },
      select: { userId: true, source: true, fromOrgId: true, friendLinkId: true },
    });
    if (places.length === 0) return { told };
    const match = await loadMatch(matchId);
    if (!match) return { told };
    const club = match.activity.org;
    const userIds = [...new Set(places.map((p) => p.userId))];
    const [rows, mems, facts] = await Promise.all([
      db.attendance.findMany({ where: { matchId, userId: { in: userIds } }, select: { userId: true, status: true } }),
      db.membership.findMany({
        where: { orgId: match.activity.orgId, userId: { in: userIds } },
        select: { userId: true, leftAt: true, guestFromOrgId: true, guestMatchId: true, guestVia: true },
      }),
      loadPeople(userIds, places.map((p) => p.fromOrgId)),
    ]);
    const statusOf = new Map(rows.map((r) => [r.userId, r.status as string]));
    const ordinary = new Set(mems.filter((m) => !m.leftAt && !isGuestMembership(m)).map((m) => m.userId));
    const friendOf = new Map(places.map((p) => [p.userId, p.friendLinkId ?? null]));

    const recipients = gameOffRecipients(
      places.map((p) => ({
        userId: p.userId,
        source: p.source,
        fromOrgId: p.fromOrgId,
        attendanceStatus: statusOf.get(p.userId) ?? null,
        ordinaryMember: ordinary.has(p.userId),
        hasPhone: !!facts.phoneOf.get(p.userId),
      })),
    );
    for (const r of recipients) {
      const phone = facts.phoneOf.get(r.userId)!;
      const lang = langFor(r.route, r.userId, facts, club?.language);
      const text = t(lang).match_cancelled_guest_dm({ club: club?.name ?? "", day: dayCommaTimeLabel(lang, match.date) });
      try {
        if (r.route.kind === "home-club") {
          // His own club's number and language, as his "you're in" was.
          if (await queueHomeClubGameOffDm({ matchId, userId: r.userId, orgId: r.route.homeOrgId, phone, text })) told++;
          continue;
        }
        // The platform channel, as the organisers' removal notice.
        try {
          await db.sentNotification.create({ data: claimData(matchId, r.userId) });
        } catch {
          continue; // already claimed: told, or being told
        }
        try {
          await queuePlatformDm({ phone, purpose: platformPurpose(friendOf.get(r.userId)), refId: `game-off:${matchId}:${r.userId}`, text, sendAfter: null });
          told++;
        } catch (err) {
          // Not queued: the claim is taken back so a later try tells him.
          await db.sentNotification.deleteMany({ where: { key: gameOffKey(matchId, r.userId) } });
          throw err;
        }
      } catch (err) {
        console.error(`[match-cancel] ${matchId}: guest ${r.userId} not told:`, err instanceof Error ? err.message : "failed");
      }
    }
    console.log(`[match-cancel] ${matchId}: ${told} guest(s) told the game is cancelled (${now.toISOString()})`);
  } catch (err) {
    console.error(`[match-cancel] ${matchId}: telling the guests failed:`, err instanceof Error ? err.message : "failed");
  }
  return { told };
}

/**
 * THE GAME IS BACK ON (review of the 30 Nov fix, finding 2). Everyone told
 * it was off (a game-off claim) hears it is back on, once: the claims are
 * read, then deleted, and only a restore whose delete removed them sends
 * (two restores at once: one sends). The route is his cancel DM's: his
 * GuestPlace's home club, else the partner ask he volunteered on (a
 * volunteer the stand-down told has no place), else the platform. The
 * words follow his row as it is NOW: still CONFIRMED or BENCH, his place
 * is kept; otherwise it was released (the partner sweep stood him down).
 * The caller has written the status. Never throws.
 */
export async function tellGuestsGameBackOn(matchId: string, now: Date = new Date()): Promise<{ told: number }> {
  let told = 0;
  try {
    const claims = await db.sentNotification.findMany({ where: { matchId, kind: GAME_OFF_KIND }, select: { id: true, targetUser: true } });
    if (claims.length === 0) return { told };
    const cleared = await db.sentNotification.deleteMany({ where: { id: { in: claims.map((c) => c.id) } } });
    if (cleared.count === 0) return { told };
    const userIds = [...new Set(claims.map((c) => c.targetUser).filter((u): u is string => !!u))];
    if (userIds.length === 0) return { told };
    const match = await loadMatch(matchId);
    if (!match) return { told };
    const club = match.activity.org;
    const [places, asks, rows] = await Promise.all([
      db.guestPlace.findMany({ where: { matchId, userId: { in: userIds } }, select: { userId: true, source: true, fromOrgId: true, friendLinkId: true } }),
      db.partnerAsk.findMany({ where: { matchId, volunteerUserIds: { hasSome: userIds } }, select: { partnerOrgId: true, volunteerUserIds: true } }),
      db.attendance.findMany({ where: { matchId, userId: { in: userIds } }, select: { userId: true, status: true } }),
    ]);
    const placeOf = new Map(places.map((p) => [p.userId, p]));
    const volunteeredFrom = new Map<string, string>();
    for (const a of asks) for (const u of a.volunteerUserIds) if (!volunteeredFrom.has(u)) volunteeredFrom.set(u, a.partnerOrgId);
    const routeOf = (userId: string): GameOffRoute => {
      const p = placeOf.get(userId);
      if (p?.source === "partner" && p.fromOrgId) return { kind: "home-club", homeOrgId: p.fromOrgId };
      if (!p && volunteeredFrom.has(userId)) return { kind: "home-club", homeOrgId: volunteeredFrom.get(userId)! };
      return { kind: "platform" };
    };
    const routes = new Map(userIds.map((u) => [u, routeOf(u)]));
    const homeIds = [...routes.values()].map((r) => (r.kind === "home-club" ? r.homeOrgId : null));
    const facts = await loadPeople(userIds, homeIds);
    const statusOf = new Map(rows.map((r) => [r.userId, r.status as string]));

    for (const userId of userIds) {
      const phone = facts.phoneOf.get(userId);
      if (!phone) continue;
      const route = routes.get(userId)!;
      const lang = langFor(route, userId, facts, club?.language);
      const p = { club: club?.name ?? "", day: dayCommaTimeLabel(lang, match.date) };
      const text = holdsAPlace(statusOf.get(userId)) ? t(lang).match_back_on_guest_dm_place_kept(p) : t(lang).match_back_on_guest_dm_place_released(p);
      try {
        if (route.kind === "home-club") {
          await db.botJob.create({ data: { orgId: route.homeOrgId, kind: "dm", phone: phone.replace(/^\+/, ""), text } });
        } else {
          await queuePlatformDm({ phone, purpose: platformPurpose(placeOf.get(userId)?.friendLinkId), refId: `game-on:${matchId}:${userId}`, text, sendAfter: null });
        }
        told++;
      } catch (err) {
        console.error(`[match-cancel] ${matchId}: guest ${userId} not told it is back on:`, err instanceof Error ? err.message : "failed");
      }
    }
    console.log(`[match-cancel] ${matchId}: ${told} guest(s) told the game is back on (${now.toISOString()})`);
  } catch (err) {
    console.error(`[match-cancel] ${matchId}: telling the guests it is back on failed:`, err instanceof Error ? err.message : "failed");
  }
  return { told };
}

function loadMatch(matchId: string) {
  return db.match.findUnique({
    where: { id: matchId },
    select: { id: true, date: true, activity: { select: { orgId: true, org: { select: { name: true, language: true } } } } },
  });
}

type People = { phoneOf: Map<string, string | null>; homeLang: Map<string, string>; poolLang: Map<string, string> };

/** Phones, home clubs' languages and pool languages, one query each. */
async function loadPeople(userIds: string[], homeOrgIds: Array<string | null>): Promise<People> {
  const homeIds = [...new Set(homeOrgIds.filter((id): id is string => !!id))];
  const [users, homes, profiles] = await Promise.all([
    db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, phoneNumber: true } }),
    homeIds.length ? db.organisation.findMany({ where: { id: { in: homeIds } }, select: { id: true, language: true } }) : Promise.resolve([]),
    db.poolProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, language: true } }),
  ]);
  return {
    phoneOf: new Map(users.map((u) => [u.id, u.phoneNumber])),
    homeLang: new Map(homes.map((o) => [o.id, o.language])),
    poolLang: new Map(profiles.map((p) => [p.userId as string, p.language])),
  };
}

/** A partner guest: his home club's language. Anyone else: his pool
 *  language, else the club's. */
function langFor(route: GameOffRoute, userId: string, f: People, clubLang: string | null | undefined): Lang {
  return route.kind === "home-club" ? normaliseLang(f.homeLang.get(route.homeOrgId)) : normaliseLang(f.poolLang.get(userId) ?? clubLang);
}
