/**
 * THE FRIEND, BOOKED (2026-10-31). Thin I/O around `rules.ts` and
 * `copy.ts`, called by the /play confirm handler (`pool/confirm.ts`) once
 * his own WhatsApp code made him a pool member, or proved the number of a
 * pool member he already was.
 *
 *   1. the refusals first (`friendBookingRefusal`): the link used or the
 *      game started or called off, the member's own number, a player
 *      already on the list, blocked by the club or paused for reports,
 *      removed from this club by an organiser (`guest-door-rules.ts`), a
 *      guest of this club for another game. Told in one DM; the link is
 *      not spent.
 *   2. the link is claimed once (compare-and-set on `usedAt`, his message
 *      id unique), so a second person with the same link, or the same
 *      message again, books nothing.
 *   3. he is placed by the one guest writer (`partner-guest.ts`
 *      `placeFriendGuest`: the club's rule, the per-match lock, in or the
 *      bench). Nothing written: the claim is given back.
 *   4. the players' group hears it once (D8, quiet hours as every
 *      unprompted post there); he gets one DM.
 *   5. (Sutton FC, 14 Dec 2026) the link's named friend already on the
 *      list, because his code gave the organiser's name-only player his
 *      number (`pool/confirm.ts`, `placeholder-claim.ts`): his place is
 *      confirmed to him and the link spent, nothing written twice. A
 *      one-off's claim made him the link's pool guest and spent the link
 *      for him already: that spent link is his booking (told once). Booked
 *      as a NEW player while a player whose name is like his is on the
 *      list: the organisers are asked once (`notifyFriendMaybeSame`), never
 *      merged by code.
 *
 * Never throws: a failure is logged and he hears the neutral line.
 */
import { db } from "../db";
import { normaliseLang } from "../i18n/lang";
import { GUEST_DOOR_SELECT, guestDoorShut } from "../guest-door-rules";
import { tellClubAboutGuest } from "../guest-notice";
import { guestNoticeTexts, joinerVerdict } from "../unassigned-joiner";
import { placeFriendGuest } from "../partner-guest";
import { buildPoolManageLink, buildSignedPoolLink } from "../pool/links";
import { friendLinkPath } from "./token";
import { queueOnce } from "../pool/queue-once";
import { friendPoolFacts, markPoolActive } from "../pool/friend-profile";
import { normaliseBenchPickMode } from "../squad-capacity";
import { friendBookedDm, friendGroupLine, friendNotBookedDm } from "./copy";
import { loadFriendMatchFacts } from "./facts";
import { loadBookedPlayers } from "./booked-players";
import { isLinksNamedFriendOnList, maybeSamePeople } from "./placeholder-claim";
import { isGuestMembership } from "../guest-membership";
import { notifyFriendMaybeSame } from "../possible-duplicate-notice";
import { friendBookingRefusal, friendLinkState, type FriendNotBooked } from "./rules";

export const FRIEND_GUEST_NOTICE_KIND = "friend-guest" as const;

export interface BookFriendArgs {
  linkId: string;
  /** His account: the number that sent the code. */
  userId: string;
  /** That number, digits, for his DM. */
  phone: string;
  /** The WhatsApp id of his code message. */
  waMessageId: string;
  /** His profile was made by this code (the DM says he joined the pool). */
  newToPool: boolean;
  /** MatchTime paused him for reports or by hand (D6): not booked. */
  blockedProfile?: boolean;
  now?: Date;
}

export type BookFriendResult = { booked: "in" | "bench" } | { booked: false; reason: FriendNotBooked };

export async function bookFriend(a: BookFriendArgs): Promise<BookFriendResult> {
  const now = a.now ?? new Date();
  try {
    const link0 = await db.friendLink.findUnique({ where: { id: a.linkId }, select: { matchId: true } });
    if (!link0) return await bookUnlocked(a, now);
    // One booking at a time per (match, person): the same code twice at
    // once books him once and tells him once (review of #488, 3). The lock
    // is held by this transaction while the writes run on their own.
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`friend-book:${link0.matchId}:${a.userId}`}))`;
        return bookUnlocked(a, now);
      },
      { maxWait: 20_000, timeout: 45_000 },
    );
  } catch (err) {
    console.error(`[friend-link] link ${a.linkId}: booking ${a.userId} failed:`, err instanceof Error ? err.message : "failed");
    return { booked: false, reason: "failed" };
  }
}

async function bookUnlocked(a: BookFriendArgs, now: Date): Promise<BookFriendResult> {
  const link = await db.friendLink.findUnique({ where: { id: a.linkId }, select: { id: true, orgId: true, matchId: true, issuedByUserId: true, friendName: true, usedAt: true, usedByUserId: true, outcome: true } });
  // HIS link already: booked by an earlier message of his, or spent for him
  // by the confirm's claim of the organiser's name-only player (a one-off,
  // now the link's pool guest: `pool/confirm.ts`, review of af0bd8de, 3).
  // His booking: nothing written, he is told once (below, `tellHim`).
  const spentForHim = !!link?.usedAt && link.usedByUserId === a.userId && (link.outcome === "in" || link.outcome === "bench") ? (link.outcome as "in" | "bench") : null;
  const facts = link ? await loadFriendMatchFacts(link.matchId) : null;
  const profile = link ? await friendPoolFacts(a.userId, link.orgId) : { language: null, displayName: null, blockedByClub: false };
  const lang = normaliseLang(profile.language ?? facts?.language);
  const manageLink = await buildPoolManageLink(a.userId);
  const refuse = async (reason: FriendNotBooked): Promise<BookFriendResult> => {
    console.log(`[friend-link] link ${a.linkId}: ${a.userId} not booked (${reason})`);
    await queueOnce(a.phone, friendNotBookedDm(lang, { reason, newToPool: a.newToPool, manageLink }), "friend-not-booked", `friend-not-booked:${a.linkId}:${a.userId}`);
    return { booked: false, reason };
  };
  if (spentForHim && !facts) return { booked: spentForHim };
  if (!link || !facts) return refuse("failed");

  const issuerName = async () => (await db.user.findUnique({ where: { id: link.issuedByUserId }, select: { name: true } }))?.name ?? "";
  const tellHim = async (status: "in" | "bench") => {
    const member = await issuerName();
    const organiserPicks = normaliseBenchPickMode(facts.benchPickMode) === "organiser";
    await safely(`his DM for link ${link.id}`, async () =>
      queueOnce(
        a.phone,
        friendBookedDm(lang, {
          club: facts.club,
          kickoff: facts.kickoff,
          venue: facts.venue,
          address: facts.address,
          mapUrl: facts.mapUrl,
          member,
          status,
          organiserPicks,
          fee: facts.fee,
          monthly: facts.monthly,
          newToPool: a.newToPool,
          manageLink,
          pullOutLink: await buildSignedPoolLink(a.userId, friendLinkPath(link.id)),
        }),
        "friend-booked",
        `friend-booked:${link.id}`,
      ),
    );
  };
  if (spentForHim) {
    await markPoolActive(a.userId, now);
    // Keyed per link: the DM goes once, whichever message asks again.
    await tellHim(spentForHim);
    return { booked: spentForHim };
  }
  const [row, mem, me] = await Promise.all([
    db.attendance.findUnique({ where: { matchId_userId: { matchId: link.matchId, userId: a.userId } }, select: { status: true } }),
    db.membership.findUnique({ where: { userId_orgId: { userId: a.userId, orgId: link.orgId } }, select: GUEST_DOOR_SELECT }),
    db.user.findUnique({ where: { id: a.userId }, select: { name: true } }),
  ]);
  const onList = row?.status === "CONFIRMED" || row?.status === "BENCH";
  const isIssuer = a.userId === link.issuedByUserId;
  // The link's named friend, already on the list: an organiser booked him by
  // name and his code gave that player his number (`pool/confirm.ts`,
  // Sutton FC 14 Dec 2026). His place is confirmed to him, not refused as
  // "already on the list"; nothing is booked twice, and the group, told by
  // the organiser already, hears nothing.
  const namedFriendOnList = isLinksNamedFriendOnList({
    friendName: link.friendName,
    userName: me?.name ?? null,
    isIssuer,
    onList,
    ordinaryMember: !!mem && !mem.leftAt && !isGuestMembership(mem),
  });
  const refusal = friendBookingRefusal({
    linkState: friendLinkState({ used: !!link.usedAt, matchStatus: facts.status, isHistorical: facts.isHistorical, kickoff: facts.kickoff, now }),
    isIssuer,
    alreadyOnMatch: onList && !namedFriendOnList,
    // The club blocked him or MatchTime paused him, or an organiser removed
    // him from this club (guest-door-rules.ts). He stays a pool member.
    blocked: guestDoorShut({ blocked: profile.blockedByClub || a.blockedProfile === true, membership: mem }),
    guestElsewhere: !!mem && !mem.leftAt && !!mem.guestMatchId && mem.guestMatchId !== link.matchId,
  });
  if (refusal) return refuse(refusal);

  if (namedFriendOnList) {
    const status: "in" | "bench" = row?.status === "BENCH" ? "bench" : "in";
    const took = await db.friendLink.updateMany({
      where: { id: link.id, usedAt: null },
      data: { usedAt: now, usedByUserId: a.userId, usedMessageId: a.waMessageId, outcome: status },
    });
    if (took.count === 0) return refuse("used");
    await markPoolActive(a.userId, now);
    await tellHim(status);
    console.log(`[friend-link] link ${link.id}: ${a.userId} was already ${status} on match ${link.matchId} (the organiser's name-only player); not booked again`);
    return { booked: status };
  }

  // Claimed once: a second person with this link, or this message again.
  const claimed = await db.friendLink.updateMany({
    where: { id: link.id, usedAt: null },
    data: { usedAt: now, usedByUserId: a.userId, usedMessageId: a.waMessageId, outcome: "in" },
  });
  if (claimed.count === 0) return refuse("used");

  const placed = await placeFriendGuest({ linkId: link.id, userId: a.userId, orgId: link.orgId, matchId: link.matchId, benchPickMode: facts.benchPickMode, issuedByUserId: link.issuedByUserId });
  if (placed.kind !== "in" && placed.kind !== "bench") {
    await db.friendLink.updateMany({ where: { id: link.id, usedMessageId: a.waMessageId }, data: { usedAt: null, usedByUserId: null, usedMessageId: null, outcome: null } });
    return refuse(placed.kind === "elsewhere" ? "elsewhere" : "failed");
  }
  await db.friendLink.update({ where: { id: link.id }, data: { outcome: placed.kind } });
  await markPoolActive(a.userId, now);

  const member = await issuerName();
  const organiserPicks = normaliseBenchPickMode(facts.benchPickMode) === "organiser";
  const clubLang = normaliseLang(facts.language);
  // In after the teams were made, with no slot (Sutton FC, 8 Dec 2026): the
  // notice says so, with how an organiser remakes the teams: the organisers'
  // words always, the players' group only when MatchTime announces the list.
  const line = friendGroupLine(clubLang, { displayName: profile.displayName ?? "", member, kickoff: facts.kickoff, status: placed.kind, organiserPicks });
  const texts = guestNoticeTexts(
    { hq: line, group: line },
    clubLang,
    profile.displayName ?? "",
    placed.kind === "in" ? await joinerVerdict(db, link.matchId, a.userId, now) : { onNoTeam: false, organisersAnnounce: false },
  );
  // The group and he are told independently, each once (review of #488, 7).
  await safely(`group notice for link ${link.id}`, () =>
    tellClubAboutGuest({ orgId: link.orgId, matchId: link.matchId, key: `friend-link:${link.id}:placed`, kind: FRIEND_GUEST_NOTICE_KIND, now, hqText: texts.hq, groupText: texts.group, prefer: "players-group-first" }),
  );
  await tellHim(placed.kind);
  // Booked as a NEW player while somebody whose name is like his is on the
  // list already: the organisers are asked, nothing is merged (Kemal).
  await safely(`the same-person question for link ${link.id}`, async () => {
    const maybe = maybeSamePeople({
      friendName: link.friendName,
      newName: me?.name ?? profile.displayName ?? null,
      newUserId: a.userId,
      issuedByUserId: link.issuedByUserId,
      booked: await loadBookedPlayers(db, { orgId: link.orgId, matchId: link.matchId }),
    });
    if (maybe.length > 0) {
      await notifyFriendMaybeSame(link.orgId, { linkId: link.id, newName: profile.displayName || me?.name || link.friendName || "?", member, oldNames: maybe.map((m) => m.name) }, { now });
    }
  });
  console.log(`[friend-link] link ${link.id}: ${a.userId} booked ${placed.kind} on match ${link.matchId}`);
  return { booked: placed.kind };
}

async function safely(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[friend-link] ${what} not queued:`, err instanceof Error ? err.message : "failed");
  }
}
