/**
 * Bot-forwarded WhatsApp `group_join` event. Auto-onboards new WhatsApp
 * group members into the matching org so admins don't have to add every
 * phone by hand at /admin/players/phones.
 *
 * Flow (per recipient phone in the payload):
 *   1. Find org by `whatsappGroupId`. 404 if the group isn't bot-enabled.
 *   2. Normalise phone to E.164. Silently ignore anything that doesn't
 *      parse — @lid recipients, weird numbers, etc.
 *   3. Upsert a `User` row keyed by phone. Brand-new users are created
 *      with the WhatsApp name when the Pi knew it (`names`, 2026-09-30),
 *      else `name=null`, filled from their first post (resolve-sender.ts)
 *      or by an admin.
 *   4. Upsert a `Membership` as PLAYER and stamp `lastSeenInGroupAt` —
 *      WhatsApp has just told us this person is in the group, which is
 *      proof of presence in exactly the sense the self-IN gate needs. If
 *      one already existed with `leftAt` set, clear it (a left member has
 *      rejoined).
 *   5. Link a phoneless placeholder (2026-09-29). When a KNOWN user gets
 *      a first or restored membership and this club holds exactly one
 *      phoneless placeholder of the same name (made by a third party's
 *      "X in"), merge it into them so their games and team place follow.
 *      Ambiguous or partial matches are only suggested. Rules:
 *      src/lib/placeholder-link-rules.ts.
 *   5b. A guest who joins becomes an ordinary member, however he got in:
 *      the invite link or an organiser's add, with or without a
 *      ClubInvitation (`adoptGuestWhoJoined`; Sutton FC, 8 Dec 2026). That
 *      is a state change, so the admins hear he joined. Any invitation of
 *      this club still waiting for anyone's answer or a link is closed
 *      with no message, for a guest and for anyone else who joins.
 *   6. Queue a `BotJob` DM to every org admin ONLY on state change: a
 *      brand-new number, a known user's FIRST membership here ("joined"),
 *      or a membership that had left ("rejoined"). Already-active members
 *      don't spam admins. In the club's language (src/lib/join-dm.ts).
 *   7. The new player welcome DM (Kemal, approved 10 Dec 2026): a
 *      first-time joiner (step 6's "new" or "first") gets one DM about how
 *      the group works, built from the club's settings, once ever, held
 *      from 22:00 to 08:00 London (src/lib/welcome-dm.ts). Never a rejoin,
 *      never an organiser. This route only serves the players' group
 *      (`whatsappGroupId`), so a join in the admin group gets nothing.
 *
 * Accepts `{ groupId, phones: string[] }` so a single event carrying
 * several added recipients gets one round-trip.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { normalisePhone } from "@/lib/phone";
import { sendAdminNotice } from "@/lib/admin-channel";
import { linkJoinerToPlaceholder, type LinkOutcome } from "@/lib/placeholder-link";
import { composeJoinDm, joinDmPath, type JoinDmInput, type JoinLinkNote } from "@/lib/join-dm";
import { usableWhatsAppName } from "@/lib/resolve-sender";
import { isGuestMembership } from "@/lib/guest-membership";
import { adoptGuestWhoJoined, closeInvitationsOnJoin } from "@/lib/pool/club-invitation";
import { queueWelcomeDm } from "@/lib/welcome-dm";
import { joinEventMayWelcome, WELCOME_BATCH_MAX } from "@/lib/welcome-dm-rules";

export async function POST(request: Request) {
  const apiKey = request.headers.get("x-api-key");
  if (apiKey !== process.env.WHATSAPP_API_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const { groupId, phones, names } = (body ?? {}) as {
    groupId?: string;
    phones?: string[];
    /** Optional (2026-09-30): the WhatsApp name the Pi already knew for a
     *  joiner, keyed by the same string as in `phones`. A Pi that does not
     *  send it changes nothing; the name is filled on their first post
     *  instead (`resolve-sender.ts`). */
    names?: Record<string, string>;
  };

  if (!groupId || !Array.isArray(phones) || phones.length === 0) {
    return NextResponse.json(
      { error: "groupId and non-empty phones[] required" },
      { status: 400 },
    );
  }

  const org = await db.organisation.findFirst({
    where: { whatsappGroupId: groupId, whatsappBotEnabled: true },
    select: { id: true, name: true, language: true },
  });
  if (!org) {
    return NextResponse.json({ ok: true, ignored: "unknown-or-disabled-group" });
  }

  type Result = {
    phone: string;
    created: boolean;
    rejoined: boolean;
    alreadyActive: boolean;
    link?: LinkOutcome["kind"];
    skipped?: string;
    userId?: string;
    name?: string | null;
  };
  const results: Result[] = [];
  /** First-time joiners of this event, welcomed after the loop (step 7). */
  const toWelcome: Array<{ userId: string; join: "new" | "first" }> = [];
  /**
   * The organisers' "joined" notices for active members MatchTime had never
   * seen in the group, sent after the loop: more than 3 in one event is a
   * bulk add of people already on the list, not people joining, and sends
   * none (review, 11 Dec 2026).
   */
  const neverSeenNotices: Array<Parameters<typeof sendAdminNotice>[0]> = [];

  for (const raw of phones) {
    const normalised = normalisePhone(raw);
    if (!normalised) {
      results.push({ phone: raw, created: false, rejoined: false, alreadyActive: false, skipped: "bad-phone" });
      continue;
    }

    const knownName = usableWhatsAppName(
      names && typeof names === "object" ? (names[raw] ?? names[normalised] ?? names[normalised.replace(/^\+/, "")]) : null,
    );

    // Step 3: find or create the user.
    let user = await db.user.findUnique({
      where: { phoneNumber: normalised },
      select: { id: true, name: true, email: true },
    });
    let created = false;
    if (!user) {
      // `email` is required + unique on User. Placeholder unique value the
      // admin can overwrite when they fill in name/email. Using the phone
      // guarantees uniqueness and makes the source obvious in the DB.
      const placeholderEmail = `wa-${normalised.replace(/^\+/, "")}@placeholder.matchtime`;
      user = await db.user.create({
        data: {
          name: knownName,
          email: placeholderEmail,
          phoneNumber: normalised,
          onboarded: false,
          isActive: true,
        },
        select: { id: true, name: true, email: true },
      });
      created = true;
    } else if (!user.name && knownName) {
      // A nameless row we already had: the Pi knows their WhatsApp name.
      await db.user.updateMany({ where: { id: user.id, name: null }, data: { name: knownName } });
      user = { ...user, name: knownName };
    }

    // Step 4: upsert membership.
    //
    // A `group_join` STAMPS `lastSeenInGroupAt` (2026-09-09). WhatsApp
    // has just told us this person was added to the group: that is proof
    // of presence of exactly the same kind as the participant sweep's
    // sighting or a message they post, and it arrives through the event
    // stream rather than the injected page code, so it survives the
    // breakage that has had the sweep down since 2026-07-07.
    //
    // Before this, the person the gate most obviously ought to trust —
    // someone we watched join, seconds ago — was created with a NULL
    // sighting and could not mark themselves in on the app. That was the
    // gap; closing it costs one field.
    //
    // Refreshed on all three branches because the fact is the same on
    // all three, and joins are rare enough that the extra write on the
    // already-active branch is free.
    const now = new Date();
    const existing = await db.membership.findUnique({
      where: { userId_orgId: { userId: user.id, orgId: org.id } },
      select: { id: true, leftAt: true, role: true, guestMatchId: true, guestFromOrgId: true, guestVia: true },
    });
    let rejoined = false;
    let alreadyActive = false;
    let neverSeen = false;
    if (!existing) {
      await db.membership.create({
        data: { userId: user.id, orgId: org.id, role: "PLAYER", lastSeenInGroupAt: now },
      });
    } else if (existing.leftAt) {
      await db.membership.update({
        where: { id: existing.id },
        data: { leftAt: null, lastSeenInGroupAt: now },
      });
      rejoined = true;
    } else {
      // An active member MatchTime has NEVER seen in the group (Liam,
      // Sutton FC, 11 Dec 2026: a pool club invitation accepted by the
      // organiser made him a full member before he was sent the group
      // link; the same for anyone added on the web or by a friend link)
      // is joining the group for the FIRST time: welcomed, and the
      // organisers hear he joined, as for any first join. Every writer of
      // the sighting (this route, the participant sweep, his own group
      // message) only ever sets it, so NULL means "never seen in the
      // group". Anyone already seen stays already-active: no DMs.
      //
      // The sighting is CLAIMED in one conditional write, so of two join
      // events racing for the same row only one sees it NULL. A guest
      // keeps his own path (step 5b) and is not claimed here.
      const claimed =
        !isGuestMembership(existing) &&
        (await db.membership.updateMany({
          where: { id: existing.id, lastSeenInGroupAt: null },
          data: { lastSeenInGroupAt: now },
        })).count === 1;
      if (claimed) {
        neverSeen = true;
      } else {
        await db.membership.update({
          where: { id: existing.id },
          data: { lastSeenInGroupAt: now },
        });
        alreadyActive = true;
      }
    }

    // Step 5b: a guest who joined is a member now, by whatever route he
    // came in (Sidney, Sutton FC, 8 Dec 2026: added by the organiser, no
    // invitation, and left a guest). Anyone else: only a waiting
    // invitation is closed.
    try {
      if (existing && isGuestMembership(existing)) {
        if (await adoptGuestWhoJoined(org.id, user.id, now)) {
          // His first join as a member: "joined", not "rejoined".
          alreadyActive = false;
          rejoined = false;
        }
      } else {
        await closeInvitationsOnJoin(org.id, user.id, now);
      }
    } catch (err) {
      console.error(`[group-join] org ${org.id}: adopting a guest who joined failed:`, err instanceof Error ? err.message : "failed");
    }

    // Step 5: link a placeholder a third party's "X in" created for this
    // person. Only for a KNOWN user whose membership here is new or
    // restored: a brand-new number has no name to match, and an
    // already-active member is no state change.
    let link: LinkOutcome = { kind: "none" };
    if (!created && !alreadyActive) {
      link = await linkJoinerToPlaceholder(org.id, user.id);
    }
    const linkNote: JoinLinkNote | undefined =
      link.kind === "linked"
        ? { kind: "linked", placeholderName: link.placeholderName, addedAt: link.addedAt }
        : link.kind === "suggest"
          ? { kind: "suggest", names: link.candidates.map((c) => c.name).filter(Boolean) }
          : undefined;

    // Step 6: tell the admins, only on a state change, through the
    // club's admin channel (slice 2a, 2026-09-30). A club on "each-admin"
    // (Sutton FC) gets exactly the DMs it got before: each admin their own
    // signed-in link, in this club (2026-09-30: the DM used to end in a
    // bare "/admin/players/phones"). An admin group gets the plain URL.
    if (!alreadyActive) {
      const displayName =
        user.name?.trim() || (link.kind === "linked" ? link.placeholderName : "") || normalised;
      const input: JoinDmInput = created
        ? { kind: "new", club: org.name, phone: normalised, name: user.name, userId: user.id, link: linkNote }
        : { kind: rejoined ? "rejoined" : "first", club: org.name, name: displayName, link: linkNote };
      const notice: Parameters<typeof sendAdminNotice>[0] = {
        orgId: org.id,
        // Always sent at once, as before the admin channel.
        holdOvernight: false,
        // Same-person admin getting DM'd about themselves would be silly.
        excludeUserId: user.id,
        nextPath: joinDmPath(input),
        text: (url) => composeJoinDm(org.language, input, url),
      };
      if (neverSeen) neverSeenNotices.push(notice);
      else await sendAdminNotice(notice);

      // Step 7 (after the loop): the player's own welcome, for a
      // first-time joiner only. A rejoin is never welcomed.
      if (!rejoined) toWelcome.push({ userId: user.id, join: created ? "new" : "first" });
    }

    results.push({
      phone: normalised,
      created,
      rejoined,
      alreadyActive,
      link: link.kind,
      userId: user.id,
      name: user.name,
    });
  }

  // Step 6b: the "joined" notices for never-seen members, unless the event
  // carried more than 3 of them (a bulk add of people already on the list).
  if (neverSeenNotices.length <= WELCOME_BATCH_MAX) {
    for (const notice of neverSeenNotices) await sendAdminNotice(notice);
  } else {
    console.log(`[group-join] org ${org.id}: ${neverSeenNotices.length} never-seen members in one event, no joined notices (bulk add)`);
  }

  // Step 7: the player's own welcome (10 Dec 2026), once ever. The rules
  // turn away an organiser, a superadmin and a joiner with no phone
  // (welcome-dm-rules.ts). One event carrying more than 3 first-time
  // joiners is a bulk add, not people joining: nobody from it is welcomed
  // (`joinEventMayWelcome`, review of 10 Dec 2026).
  if (joinEventMayWelcome(toWelcome.length)) {
    const now = new Date();
    for (const w of toWelcome) {
      try {
        await queueWelcomeDm({ orgId: org.id, userId: w.userId, join: w.join, now });
      } catch (err) {
        console.error(`[group-join] org ${org.id}: welcome DM failed:`, err instanceof Error ? err.message : "failed");
      }
    }
  } else if (toWelcome.length > 0) {
    console.log(`[group-join] org ${org.id}: ${toWelcome.length} first-time joiners in one event, no welcome (bulk add)`);
  }

  return NextResponse.json({ ok: true, orgId: org.id, results });
}
