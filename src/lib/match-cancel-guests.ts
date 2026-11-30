/**
 * A CANCELLED MATCH TELLS ITS GUESTS (incident of 30 Nov 2026, Monday night
 * vets: a Sutton FC guest holding a place was never told the game was off,
 * because the only notice was the vets' players' group post and he is not
 * in that group).
 *
 * Called by the cancel core (`match-cancel.ts` `cancelMatchById`, every
 * door: the web page, HQ, the players' group, the call-off offer) right
 * after the group post, and by the web's bulk cancel
 * (`app/actions/block-bookings.ts`), for a game still to come. Who is told
 * and by which route is `match-cancel-guests-rules.ts`. Each person is
 * claimed once (`gameOffKey`, shared with the partner sweep's stand-down),
 * so nobody gets two messages. Never throws.
 */
import { db } from "./db";
import { dayCommaTimeLabel } from "./i18n/dates";
import { normaliseLang } from "./i18n/lang";
import { t } from "./i18n/t";
import { isGuestMembership } from "./guest-membership";
import { queuePlatformDm } from "./platform-jobs";
import { gameOffRecipients } from "./match-cancel-guests-rules";
import { GAME_OFF_KIND, gameOffKey } from "./match-cancel-keys";

/** Claim the one "your game is cancelled" message for this person. False:
 *  already claimed (told, or being told), so say nothing. */
export async function claimGameOffNotice(matchId: string, userId: string): Promise<boolean> {
  try {
    await db.sentNotification.create({ data: { key: gameOffKey(matchId, userId), kind: GAME_OFF_KIND, matchId, targetUser: userId } });
    return true;
  } catch {
    return false;
  }
}

export async function tellGuestsGameOff(matchId: string, now: Date = new Date()): Promise<{ told: number }> {
  let told = 0;
  try {
    const places = await db.guestPlace.findMany({
      where: { matchId, result: "booked" },
      select: { userId: true, source: true, fromOrgId: true },
    });
    if (places.length === 0) return { told };
    const match = await db.match.findUnique({
      where: { id: matchId },
      select: { id: true, date: true, activity: { select: { orgId: true, org: { select: { name: true, language: true } } } } },
    });
    if (!match) return { told };
    const club = match.activity.org;
    const userIds = [...new Set(places.map((p) => p.userId))];
    const homeIds = [...new Set(places.map((p) => p.fromOrgId).filter((id): id is string => !!id))];
    const [rows, mems, users, homes, profiles] = await Promise.all([
      db.attendance.findMany({ where: { matchId, userId: { in: userIds } }, select: { userId: true, status: true } }),
      db.membership.findMany({
        where: { orgId: match.activity.orgId, userId: { in: userIds } },
        select: { userId: true, leftAt: true, guestFromOrgId: true, guestMatchId: true, guestVia: true },
      }),
      db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, phoneNumber: true } }),
      homeIds.length ? db.organisation.findMany({ where: { id: { in: homeIds } }, select: { id: true, language: true } }) : Promise.resolve([]),
      db.poolProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, language: true } }),
    ]);
    const statusOf = new Map(rows.map((r) => [r.userId, r.status as string]));
    const phoneOf = new Map(users.map((u) => [u.id, u.phoneNumber]));
    const ordinary = new Set(mems.filter((m) => !m.leftAt && !isGuestMembership(m)).map((m) => m.userId));
    const homeLang = new Map(homes.map((o) => [o.id, o.language]));
    const poolLang = new Map(profiles.map((p) => [p.userId as string, p.language]));

    const recipients = gameOffRecipients(
      places.map((p) => ({
        userId: p.userId,
        source: p.source,
        fromOrgId: p.fromOrgId,
        attendanceStatus: statusOf.get(p.userId) ?? null,
        ordinaryMember: ordinary.has(p.userId),
        hasPhone: !!phoneOf.get(p.userId),
      })),
    );
    for (const r of recipients) {
      const phone = phoneOf.get(r.userId)!;
      try {
        if (!(await claimGameOffNotice(matchId, r.userId))) continue;
        if (r.route.kind === "home-club") {
          // His own club's number and language, as his "you're in" was.
          const lang = normaliseLang(homeLang.get(r.route.homeOrgId));
          await db.botJob.create({
            data: {
              orgId: r.route.homeOrgId,
              kind: "dm",
              phone: phone.replace(/^\+/, ""),
              text: t(lang).match_cancelled_guest_dm({ club: club?.name ?? "", day: dayCommaTimeLabel(lang, match.date) }),
            },
          });
        } else {
          // The platform channel, his pool language else the club's, as the
          // organisers' removal notice (`pool/removal.ts`).
          const lang = normaliseLang(poolLang.get(r.userId) ?? club?.language);
          await queuePlatformDm({
            phone,
            purpose: "pool-removed",
            refId: `game-off:${matchId}:${r.userId}`,
            text: t(lang).match_cancelled_guest_dm({ club: club?.name ?? "", day: dayCommaTimeLabel(lang, match.date) }),
            sendAfter: null,
          });
        }
        told++;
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
