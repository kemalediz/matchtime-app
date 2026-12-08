/**
 * WHO MAY CHANGE A PLAYER'S NUMBER OR NAME (2026-10-18, security fix).
 *
 * A phone number is a sign-in on MatchTime: `verifyPhoneSignIn` finds the
 * user by `User.phoneNumber` and signs them in, and every rating or sign-in
 * link MatchTime DMs goes to that number. `User.phoneNumber` and
 * `User.name` are GLOBAL: one row per person, shared by every club they
 * play at. So a club admin who could set the number on someone else's
 * account could sign in as that person, and a club admin who could rename
 * them would rename them at every other club too.
 *
 * The rule, in one place:
 *
 *   A club admin may change a player's number or name ONLY when the club
 *   OWNS that user record: nobody has ever signed in as it, and it belongs
 *   to no other club (current or past, guest rows included).
 *
 * "Has signed in" is traced from what the code actually writes:
 *   - `onboarded` is set true by every sign-in that proves the phone:
 *     WhatsApp code sign-in and sign-up (phone-signup.ts), the claim flow
 *     (claim.ts) and the /welcome form (players.ts completeOnboarding).
 *     It counts while the record holds a phone: onboarded with no phone
 *     and no other credential is a legacy seed nobody can sign in as
 *     (2026-12-08, see `hasOwnSignIn`);
 *   - an OAuth `Account` row (Google, the platform owner's fallback);
 *   - a `password` or an `emailVerified` stamp (legacy; none today);
 *   - a real email: every record MatchTime makes for a player it has not
 *     met uses a synthetic `@placeholder.matchtime` / `@matchtime.local`
 *     address (or the legacy `@matchday.local`), so anything else came
 *     from the person.
 * Sessions are JWT (auth.ts), so there are no Session rows to consult.
 *
 * Second rule (createPlayer / addPlayerToMatch / the setup wizard): a
 * number typed by an admin that already belongs to a user who is not a
 * member of this club is refused, never silently attached. The answer
 * names nobody and no club.
 *
 * Third rule: the player-editing admin actions need an approved club, or a
 * platform superadmin. A draft or pending club's owner sees only the
 * connect panel (admin/layout.tsx), so nothing they legitimately do needs
 * these actions.
 */
import { isGuestMembership } from "@/lib/guest-membership";
import { db } from "./db";
import { t, type Strings } from "./i18n/t";
import { isClubApproved } from "./club-approval-state";
import { isPlaceholderEmail } from "./placeholder-email";

/** Every synthetic address MatchTime mints for a player it has not met
 *  (placeholder-email.ts, the one shared definition). */
export { isPlaceholderEmail };

export interface OwnershipFacts {
  email: string | null;
  onboarded: boolean;
  /** Does the record hold a phone number? A phone is how a player signs in
   *  (a WhatsApp code, or a link DM'd to it). Absent means unknown, and
   *  unknown fails closed: `onboarded` then counts on its own. */
  hasPhone?: boolean;
  password: string | null;
  emailVerified: Date | null;
  isSuperadmin: boolean;
  accountCount: number;
  /** `guestMatchId` marks any guest row (partner or pool); `guestFromOrgId`
   *  is a partner guest's home club, the only thing "lent out" reads. */
  memberships: Array<{ orgId: string; guestFromOrgId: string | null; guestMatchId?: string | null }>;
  /** The clubs, among those where he holds a guest row, where his
   *  attendance history has anything the guest flow did not write
   *  (`GUEST_PLACE_CAUSES`). Loaded only when he holds a guest row;
   *  absent means unknown, and unknown fails closed. */
  guestOrgsWithOtherHistory?: string[];
}

/**
 * The attendance-event causes a GUEST PLACE can carry at the club he
 * guests at: the volunteer writer itself, and the moves that act on any
 * place there (an organiser pick, a bench claim or the bench moving him
 * up, the rolling squad, a format switch). Anything else at that club (his own IN, an admin's
 * edit, a merge) is history of his own there.
 */
export const GUEST_PLACE_CAUSES = ["partner-ask", "organiser-pick", "bench-claim", "bench-moved-up", "rolling-squad", "format-switch"] as const;

/**
 * Can somebody sign in as this record? (pure)
 *
 * `onboarded` counts only while the record has a phone, or its phone is
 * unknown (2026-12-08, the Eren merge at Sutton FC). Every sign-in a player
 * has goes through the phone: the WhatsApp code and every sign-in link are
 * sent to `User.phoneNumber`. A record that is onboarded but holds no phone,
 * no OAuth account, no password, no verified email and only a placeholder
 * address has no way in at all (the 30 legacy `@matchday.local` seeds of
 * the 2026-04 Sutton rebuild are exactly this). Such a record is the club's
 * like any placeholder: giving it a number creates the first sign-in rather
 * than taking over somebody's. Once it has a phone, the 2026-10-18 rule is
 * back in full: the club may not change the number of a record somebody
 * signs in on.
 */
export function hasOwnSignIn(f: OwnershipFacts): boolean {
  return (
    (f.onboarded && f.hasPhone !== false) ||
    f.accountCount > 0 ||
    !!f.password ||
    !!f.emailVerified ||
    f.isSuperadmin ||
    !isPlaceholderEmail(f.email)
  );
}

/**
 * Does club `orgId` own this user record? (pure) No own sign-in, an
 * ordinary (non-guest) membership at this club, and every other row is a
 * guest row this club lent him out on (`guestFromOrgId === orgId`).
 *
 * The lent-out clause (2026-10-22): a partner ask makes a guest row at the
 * asking club for the home club's volunteer. Without it, the home club lost
 * its own placeholder the moment he volunteered and could no longer name
 * him (C2, MT Test / Friday MT Community). The partner club never gains
 * anything from it: its only row is a guest row, which is not ordinary.
 */
export function clubOwnsUser(f: OwnershipFacts, orgId: string): boolean {
  if (hasOwnSignIn(f)) return false;
  // Ordinary means not a guest of either kind: a POOL guest's row (no home
  // club) is never this club's claim on his record (L5a).
  const ordinaryHere = (m: OwnershipFacts["memberships"][number]) => m.orgId === orgId && !isGuestMembership(m);
  if (!f.memberships.some(ordinaryHere)) return false;
  // A lent-out row counts only while the club he guests at holds nothing
  // of his but guest places (adversarial review, 2026-10-22): a FORMER
  // ordinary member there who volunteers has his old row relabelled as a
  // guest row (partner-guest.ts writePlace), and that history is not this
  // club's to take over. Unknown history fails closed.
  const otherHistory = f.guestOrgsWithOtherHistory;
  // Partner-specific: only a partner guest has a home club to be lent out
  // by. A pool guest row at another club is never lent out by this one.
  const lentOut = (m: OwnershipFacts["memberships"][number]) =>
    m.orgId !== orgId && m.guestFromOrgId === orgId && !!otherHistory && !otherHistory.includes(m.orgId);
  return f.memberships.every((m) => ordinaryHere(m) || lentOut(m));
}

export async function loadOwnershipFacts(userId: string): Promise<OwnershipFacts | null> {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      onboarded: true,
      phoneNumber: true,
      password: true,
      emailVerified: true,
      isSuperadmin: true,
      _count: { select: { accounts: true } },
      memberships: { select: { orgId: true, guestFromOrgId: true, guestMatchId: true } },
    },
  });
  if (!u) return null;
  const memberships = u.memberships ?? [];
  const guestOrgIds = [...new Set(memberships.filter((m) => isGuestMembership(m)).map((m) => m.orgId))];
  const guestOrgsWithOtherHistory =
    guestOrgIds.length === 0
      ? []
      : [
          ...new Set(
            (
              await db.attendanceEvent.findMany({
                where: { userId, orgId: { in: guestOrgIds }, cause: { notIn: [...GUEST_PLACE_CAUSES] } },
                select: { orgId: true },
              })
            ).map((e) => e.orgId),
          ),
        ];
  return {
    email: u.email,
    onboarded: u.onboarded,
    // Only an explicit null is "no phone"; anything unloaded fails closed.
    hasPhone: u.phoneNumber !== null,
    password: u.password,
    emailVerified: u.emailVerified,
    isSuperadmin: u.isSuperadmin,
    accountCount: u._count?.accounts ?? 0,
    memberships,
    guestOrgsWithOtherHistory,
  };
}

export async function isClubOwnedUser(userId: string, orgId: string): Promise<boolean> {
  const f = await loadOwnershipFacts(userId);
  return !!f && clubOwnsUser(f, orgId);
}

export type GuardRefusal = {
  ok: false;
  error: string;
  reason: "club-not-approved" | "player-owns-account" | "number-on-matchtime";
};

export interface PlayerEditContext {
  /** The club's string table, for any refusal the caller words itself. */
  s: Strings;
  /** Set when the actor may not edit this club's players at all. */
  refusal: GuardRefusal | null;
}

/**
 * The club gate (rule 3) plus the club's language. Call after
 * `requireOrgAdmin`. A platform superadmin passes whatever the club's
 * approval state; everyone else needs an approved club.
 */
export async function playerEditContext(actorId: string, orgId: string): Promise<PlayerEditContext> {
  const [org, actor] = await Promise.all([
    db.organisation.findUnique({ where: { id: orgId }, select: { approvalStatus: true, language: true } }),
    db.user.findUnique({ where: { id: actorId }, select: { isSuperadmin: true } }),
  ]);
  const s = t(org?.language);
  if (actor?.isSuperadmin) return { s, refusal: null };
  if (!org || !isClubApproved(org)) {
    return { s, refusal: { ok: false, reason: "club-not-approved", error: s.pg_err_club_not_approved } };
  }
  return { s, refusal: null };
}

export function ownsAccountRefusal(s: Strings): GuardRefusal {
  return { ok: false, reason: "player-owns-account", error: s.pg_err_player_owns_account };
}

export function numberOnMatchTimeRefusal(s: Strings): GuardRefusal {
  return { ok: false, reason: "number-on-matchtime", error: s.pg_err_number_on_matchtime };
}
