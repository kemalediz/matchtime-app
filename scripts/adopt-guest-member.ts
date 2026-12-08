/**
 * ADOPT A GUEST WHO IS IN THE CLUB'S GROUP (Sutton FC, 8 Dec 2026).
 *
 * One-off for a join the live code missed: Sidney, a partner guest from
 * Monday night vets, was added to Sutton FC's WhatsApp group by the
 * organiser on 8 Dec with no ClubInvitation, and his membership stayed a
 * guest row. The fixed group-join and participant sweep now adopt such a
 * guest themselves (`adoptGuestWhoJoined`); this applies the same change
 * to one person by hand.
 *
 *   node --env-file=.env --import tsx scripts/adopt-guest-member.ts                     (dry run, Sidney at Sutton FC)
 *   node --env-file=.env --import tsx scripts/adopt-guest-member.ts --apply             (writes)
 *   ... --org <orgId> --user <userId>                                                    (someone else)
 *
 * DRY RUN IS THE DEFAULT and only reads: his membership in the club (guest
 * marks, left, seen in the group, seed, Elo), and the club's invitations
 * to him that would be closed.
 *
 * --apply calls `adoptGuestWhoJoined`, the live code's own writer: the
 * guest marks are cleared (`keepGuestAsMember`, role PLAYER), so his seed,
 * Elo, games and ratings at the club stay his; his partner club is not
 * touched; an invitation still waiting is closed as "withdrawn" and its
 * DMs not yet with the Pi are CANCELLED. Nothing is queued: no BotJob, no
 * PlatformJob, no admin notice, no message of any kind. No model calls.
 *
 * Refuses unless he is a current guest row (not left) whom WhatsApp has
 * seen in the group (`lastSeenInGroupAt` set). Never prints a phone number.
 */
import { db } from "../src/lib/db";
import { isGuestMembership } from "../src/lib/guest-membership";
import { adoptGuestWhoJoined } from "../src/lib/pool/club-invitation";

const SUTTON_FC = "cmnnwhdx30000zfr85q18lyy9";
const SIDNEY = "cmvzuu4sx000v08i7f4ifm5f3";

function parseArgs(argv: string[]): { apply: boolean; orgId: string; userId: string } {
  let apply = false;
  let orgId = SUTTON_FC;
  let userId = SIDNEY;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") apply = true;
    else if (a === "--org" && argv[i + 1]) orgId = argv[++i];
    else if (a === "--user" && argv[i + 1]) userId = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  return { apply, orgId, userId };
}

const MEMBERSHIP_SELECT = {
  id: true,
  role: true,
  leftAt: true,
  lastSeenInGroupAt: true,
  guestMatchId: true,
  guestFromOrgId: true,
  guestVia: true,
  seedRating: true,
  matchRating: true,
} as const;

async function main() {
  const { apply, orgId, userId } = parseArgs(process.argv.slice(2));
  const [org, user, m] = await Promise.all([
    db.organisation.findUnique({ where: { id: orgId }, select: { name: true } }),
    db.user.findUnique({ where: { id: userId }, select: { name: true } }),
    db.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: MEMBERSHIP_SELECT }),
  ]);
  if (!org) throw new Error(`No club ${orgId}`);
  if (!user) throw new Error(`No user ${userId}`);
  console.log(`${apply ? "APPLY" : "DRY RUN"}: ${user.name ?? "(no name)"} (${userId}) at ${org.name} (${orgId})`);
  if (!m) throw new Error("He has no membership in this club: nothing to adopt.");
  console.log("  membership before:", JSON.stringify(m));

  const invitations = await db.clubInvitation.findMany({
    where: { orgId, userId },
    select: { id: true, origin: true, status: true, linkSentAt: true, handedOverAt: true, createdAt: true },
  });
  // Closed on --apply unless an approved one's link is already on its way or delivered (closeInvitationsOnJoin).
  const toClose = invitations.filter((i) => i.status === "open" || (i.status === "accepted" && !i.handedOverAt));
  console.log(`  invitations from this club: ${invitations.length}; may close: ${toClose.map((i) => `${i.id} (${i.status})`).join(", ") || "none"}`);

  if (!isGuestMembership(m)) {
    console.log("  He is an ordinary member already: nothing to do.");
    return;
  }
  if (m.leftAt) throw new Error("He has left this club (leftAt set): not adopted by this script.");
  if (!m.lastSeenInGroupAt) throw new Error("WhatsApp has never seen him in this club's group: not adopted.");

  if (!apply) {
    console.log("  Would clear guestMatchId, guestFromOrgId, guestVia (role PLAYER); seed and Elo unchanged. Re-run with --apply.");
    return;
  }

  const adopted = await adoptGuestWhoJoined(orgId, userId, new Date());
  const after = await db.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: MEMBERSHIP_SELECT });
  console.log(`  adopted: ${adopted}`);
  console.log("  membership after:", JSON.stringify(after));
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
