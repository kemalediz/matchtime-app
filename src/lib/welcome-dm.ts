/**
 * THE NEW PLAYER WELCOME DM, THE FLOW (Kemal, approved 10 Dec 2026 22:08).
 * Thin I/O around the pure rules (`welcome-dm-rules.ts`: the words, who,
 * once, when).
 *
 * Callers, both only after the join was SEEN in the players' group (never
 * on an invite alone):
 *   - the group-join route, for a brand-new number or a known user's first
 *     membership in the club (a guest made a member included);
 *   - the participant sweep (sync-participants), for a membership it made
 *     because the join event was missed.
 * Both look the club up by `whatsappGroupId`, the players' group, so a join
 * in the admin group (HQ) never reaches here.
 *
 * ONCE EVER. The marker (`SentNotification`, `welcomeDmKey`) and the DM
 * (`BotJob` kind "dm", the queue every club DM goes through) are written in
 * ONE transaction and the key is unique, so a later sighting, the sweep or
 * a retry can never send a second one.
 *
 * No model. Never throws: a failure is logged (ids only, never a phone) and
 * the join goes on.
 */
import { db } from "./db";
import { HELLO_ORG_SELECT, firstName, helloInputFromOrg, type HelloOrgRow } from "./group-hello";
import {
  WELCOME_DM_KIND,
  composeWelcomeDm,
  welcomeDmDecision,
  welcomeDmKey,
  welcomeDmSendAfter,
  type WelcomeDmSkip,
  type WelcomeJoin,
} from "./welcome-dm-rules";

export type WelcomeDmOutcome = "queued" | "had" | WelcomeDmSkip | "no-club" | "not-member" | "failed";

export async function queueWelcomeDm(a: { orgId: string; userId: string; join: WelcomeJoin; now: Date }): Promise<WelcomeDmOutcome> {
  // Rejoins and later sightings stop here, before any read.
  const early = welcomeDmDecision({ join: a.join, role: null, hasPhone: true });
  if (!early.send) return early.skip;
  try {
    const [org, membership, user] = await Promise.all([
      db.organisation.findUnique({ where: { id: a.orgId }, select: { ...HELLO_ORG_SELECT, name: true } }),
      db.membership.findUnique({ where: { userId_orgId: { userId: a.userId, orgId: a.orgId } }, select: { role: true, leftAt: true } }),
      db.user.findUnique({ where: { id: a.userId }, select: { name: true, phoneNumber: true } }),
    ]);
    if (!org) return "no-club";
    if (!membership || membership.leftAt) return "not-member";
    const decision = welcomeDmDecision({ join: a.join, role: membership.role, hasPhone: !!user?.phoneNumber });
    if (!decision.send) return decision.skip;

    const games = await db.activity.findMany({ where: { orgId: a.orgId, isActive: true }, select: { name: true, time: true } });
    const text = composeWelcomeDm({
      // The organiser's name is only the hello's "optional" tag, which the
      // welcome never shows.
      hello: helloInputFromOrg(org as HelloOrgRow, null),
      club: org.name,
      player: firstName(user!.name),
      games,
    });
    const sendAfter = welcomeDmSendAfter(a.now);
    const phone = user!.phoneNumber!.replace(/^\+/, "");
    const queued = await db.$transaction(async (tx) => {
      const { count } = await tx.sentNotification.createMany({
        data: [{ key: welcomeDmKey(a.orgId, a.userId), kind: WELCOME_DM_KIND, targetUser: a.userId }],
        skipDuplicates: true,
      });
      if (count !== 1) return false;
      await tx.botJob.create({ data: { orgId: a.orgId, kind: "dm", phone, text, ...(sendAfter ? { sendAfter } : {}) } });
      return true;
    });
    if (!queued) return "had";
    console.log(`[welcome-dm] club ${a.orgId}: welcome queued for ${a.userId}${sendAfter ? ` (held to ${sendAfter.toISOString()})` : ""}`);
    return "queued";
  } catch (err) {
    console.error(`[welcome-dm] club ${a.orgId}: welcome for ${a.userId} failed:`, err instanceof Error ? err.message : "failed");
    return "failed";
  }
}
