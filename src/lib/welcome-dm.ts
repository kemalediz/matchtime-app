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
  parseWelcomeAboutKey,
  welcomeJobVerdict,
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
      db.user.findUnique({ where: { id: a.userId }, select: { name: true, phoneNumber: true, isSuperadmin: true } }),
    ]);
    if (!org) return "no-club";
    if (!membership || membership.leftAt) return "not-member";
    const decision = welcomeDmDecision({
      join: a.join,
      role: membership.role,
      hasPhone: !!user?.phoneNumber,
      superadmin: user?.isSuperadmin === true,
    });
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
      // `aboutKey`: the send-time check (`welcomeJobVerdicts`) finds the club
      // and the person by it.
      await tx.botJob.create({
        data: { orgId: a.orgId, kind: "dm", phone, text, aboutKey: welcomeDmKey(a.orgId, a.userId), ...(sendAfter ? { sendAfter } : {}) },
      });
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

// ── At send time ─────────────────────────────────────────────────────

export type WelcomeJobVerdict = "send" | "drop" | "hold";

/**
 * THE SEND-TIME CHECK ON QUEUED WELCOMES (review, 10 Dec 2026), read by the
 * scheduler's BotJob block beside the pay links' (`payLinkJobVerdicts`,
 * pay-link-job.ts, whose shape this follows). A welcome held overnight goes
 * at 08:00 only if he is still an ordinary active member of the club
 * (`welcomeJobVerdict`). Verdict per welcome job (any other job gets none):
 *   send  hand it to the Pi;
 *   drop  he left, or became an organiser: the unsent job is deleted, never
 *         sent (a delete, not a `sentAt` stamp: stamped jobs read as
 *         messages MatchTime sent, reply-context.ts). His once-ever marker
 *         stays, so a later rejoin is not welcomed either;
 *   hold  already claimed by the Pi (its `botjob-<id>` row exists), a
 *         preview poll (nothing is written), or the check failed: left as
 *         it is and looked at again next poll. Never "send on failure".
 */
export async function welcomeJobVerdicts(
  jobs: ReadonlyArray<{ id: string; aboutKey: string | null }>,
  opts: { preview?: boolean } = {},
): Promise<Map<string, WelcomeJobVerdict>> {
  const out = new Map<string, WelcomeJobVerdict>();
  const welcomes = jobs.flatMap((j) => {
    const about = parseWelcomeAboutKey(j.aboutKey);
    return about ? [{ id: j.id, ...about }] : [];
  });
  if (welcomes.length === 0) return out;
  try {
    const [members, users, claims] = await Promise.all([
      db.membership.findMany({
        where: { OR: welcomes.map((w) => ({ orgId: w.orgId, userId: w.userId })) },
        select: { orgId: true, userId: true, role: true, leftAt: true },
      }),
      db.user.findMany({ where: { id: { in: [...new Set(welcomes.map((w) => w.userId))] } }, select: { id: true, isSuperadmin: true } }),
      db.sentNotification.findMany({ where: { key: { in: welcomes.map((w) => `botjob-${w.id}`) } }, select: { key: true } }),
    ]);
    const memberOf = new Map(members.map((m) => [`${m.orgId}:${m.userId}`, m]));
    const superadmins = new Set(users.filter((u) => u.isSuperadmin).map((u) => u.id));
    const claimed = new Set(claims.map((c) => c.key));
    const drops: string[] = [];
    for (const w of welcomes) {
      if (claimed.has(`botjob-${w.id}`)) {
        out.set(w.id, "hold");
        continue;
      }
      const m = memberOf.get(`${w.orgId}:${w.userId}`) ?? null;
      const verdict = welcomeJobVerdict({ membership: m ? { role: String(m.role), leftAt: m.leftAt } : null, superadmin: superadmins.has(w.userId) });
      if (verdict === "send") out.set(w.id, "send");
      else if (opts.preview) out.set(w.id, "hold");
      else drops.push(w.id);
    }
    if (drops.length > 0) {
      await db.botJob.deleteMany({ where: { id: { in: drops }, sentAt: null } });
      for (const id of drops) out.set(id, "drop");
      console.log(`[welcome-dm] ${drops.length} held welcome(s) dropped at send time: no longer an active member`);
    }
  } catch (err) {
    console.error("[welcome-dm] send-time check failed, holding the welcomes this poll:", err instanceof Error ? err.message : "failed");
    for (const w of welcomes) out.set(w.id, "hold");
  }
  return out;
}
