/**
 * THE FRIEND IS THE PLAYER AN ORGANISER ADDED BY NAME (Sutton FC,
 * 14 Dec 2026). Pure: no Prisma, no clock.
 *
 * The incident: a member got a friend link for "Erhan Duran" in the
 * morning. At 17:36 an organiser tagged MatchTime "our guest Erhan Duran is
 * IN": who-is-who placed the name on nobody, so a phoneless provisional
 * player "Erhan Duran" was made and CONFIRMED. At 19:10 Erhan sent the
 * link's code from his own phone: the confirm (`pool/confirm.ts`) looks a
 * User up by NUMBER only, found none, made a second User "Erhan", and the
 * booking (`book.ts`) CONFIRMED him too. One man, two places on the list.
 *
 * NEVER TWO PEOPLE MERGED ON A NAME ALONE (Kemal, 14 Dec 2026). The code
 * claims a placeholder only when ALL of these hold:
 *   - the link was issued for this match, with a name (`friendName`);
 *   - on THAT match exactly ONE booked player (in or bench) has, folded
 *     for case, accents and spaces (`normaliseName`), exactly the link's
 *     whole name: never a first name, a prefix or an alias;
 *   - that player has no number, is no guest, belongs to this club only,
 *     is not the link's own member, and was made from a name alone (the
 *     organiser's or a third party's add, still a review placeholder).
 * The claimed player then becomes the link's POOL GUEST for that match
 * (Kemal, 14 Dec 2026), as any friend booking makes him. Anything else is today's behaviour: a new account, booked, and the
 * organisers are asked once whether he is the booked player whose name is
 * like his (`maybeSamePeople`). Nothing is merged by code.
 */
import { normaliseName } from "../name-normalise";

/** Same whole name, folded. A name that folds to under 2 letters is nobody. */
export function sameFullName(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ka = normaliseName(a);
  return ka.length >= 2 && ka === normaliseName(b);
}

export interface ClubPlayerForClaim {
  userId: string;
  name: string | null;
  phoneNumber: string | null;
  email: string;
  /** Set by the provisional (organiser / third-party / pushname) adds. */
  provisionallyAddedAt: Date | null;
  /** Any guest mark on THIS club's membership (`isGuestMembership`). */
  guest: boolean;
  /** Memberships across ALL clubs. */
  clubCount: number;
}

/** A record MatchTime made from a name alone: the provisional add
 *  (`provisional+` email, or still flagged for review), or an organiser's
 *  name-only add on /admin/players (`manual-…@placeholder.matchtime`). */
export function isNameOnlyPlaceholder(p: Pick<ClubPlayerForClaim, "email" | "provisionallyAddedAt">): boolean {
  if (p.provisionallyAddedAt) return true;
  return p.email.startsWith("provisional+") || (p.email.startsWith("manual-") && p.email.endsWith("@placeholder.matchtime"));
}

/**
 * The booking (`book.ts`): the sender is already on this match's list and
 * is the link's named friend: his code claimed the placeholder, which made
 * him this link's pool guest for this match (live guest marks for it and
 * the `GuestPlace` by this link, `markClaimedFriendAsPoolGuest`), and his
 * whole name is the link's. His place is confirmed to him, not refused as
 * "already on the list", and nothing is booked twice.
 */
export function isLinksNamedFriendOnList(args: {
  friendName: string | null;
  userName: string | null;
  isIssuer: boolean;
  onList: boolean;
  /** A live pool-guest membership of the link's club for this match, with
   *  his `GuestPlace` there recorded as by THIS link. */
  guestByThisLink: boolean;
}): boolean {
  return args.onList && !args.isIssuer && args.guestByThisLink && sameFullName(args.userName, args.friendName);
}

/**
 * The claim when the code arrives. `booked` are the players on the link's
 * match (in or bench), each a current member of the club. The userId to
 * claim, or null for today's behaviour.
 */
export function friendPlaceholderToClaim(args: {
  friendName: string | null;
  issuedByUserId: string;
  booked: readonly ClubPlayerForClaim[];
}): string | null {
  const { friendName } = args;
  if (!friendName) return null;
  const same = args.booked.filter((p) => sameFullName(p.name, friendName));
  // None, or two of that name on the list: nobody can tell, the organisers decide.
  if (same.length !== 1) return null;
  const p = same[0];
  if (p.userId === args.issuedByUserId) return null;
  if (p.phoneNumber) return null;
  if (p.guest) return null;
  if (p.clubCount !== 1) return null;
  if (!isNameOnlyPlaceholder(p)) return null;
  return p.userId;
}

/**
 * A friend booked as a NEW player: the players already on that match who
 * may be him. Only phoneless players made from a name alone (a real member
 * with a number is a person of his own, review of 1ef9104e, 3), whose whole
 * name, or exact first name, is the link's or his own. Never a prefix. Only
 * a question to the organisers; never merged.
 */
export function maybeSamePeople(args: {
  friendName: string | null;
  newName: string | null;
  newUserId: string;
  issuedByUserId: string;
  booked: readonly ClubPlayerForClaim[];
}): Array<{ userId: string; name: string }> {
  const keys = [args.friendName, args.newName].filter((n): n is string => !!n).map(normaliseName).filter((k) => k.length >= 2);
  const first = (k: string) => k.split(" ")[0] ?? "";
  const alike = (name: string) => {
    const k = normaliseName(name);
    return k.length >= 2 && keys.some((x) => x === k || first(x) === first(k));
  };
  return args.booked
    .filter((p) => p.userId !== args.newUserId && p.userId !== args.issuedByUserId)
    .filter((p) => !p.phoneNumber && isNameOnlyPlaceholder(p) && !!p.name && alike(p.name))
    .map((p) => ({ userId: p.userId, name: p.name as string }));
}
