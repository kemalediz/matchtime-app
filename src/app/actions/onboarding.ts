"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { onboardingUserKey, withOrgAiBudget } from "@/lib/ai-budget";
import { parseWhatsAppChat, type ParsedChat } from "@/lib/whatsapp-parser";
import { findPreset } from "@/lib/sport-presets";
import { isLivePreset, liveSportPresets } from "@/lib/pool/sports";
import { setCurrentOrgId } from "@/lib/org";
import { normalisePhone } from "@/lib/phone";
import { analyzeForOnboarding, type OnboardingAnalysis } from "@/lib/onboarding-analyzer";
import { selfJoinEnabledForRequest } from "@/lib/self-join-flag";
import { revalidatePath } from "next/cache";
import { scheduleVenueResolveForOrg } from "@/lib/venue-location-schedule";
import { VENUE_MIN_LENGTH, VENUE_TOO_SHORT } from "@/lib/activity-update";
import { newClubQuietHoursFields } from "@/lib/message-hours";
import { refusal, type Refusal } from "@/lib/action-result";

/**
 * Server-side counterpart for the onboarding wizard (/onboarding).
 *
 * All actions require an authenticated session but DO NOT require an
 * existing org — this is how a new admin gets one in the first place.
 *
 * Safety: this file never touches existing Organisations, Activities,
 * Users or Memberships belonging to other orgs. Everything is additive.
 */

export interface ParsedChatSummary {
  groupName: string | null;
  firstMessageAt: string | null;
  lastMessageAt: string | null;
  totalMessages: number;
  authors: Array<{
    name: string;
    phone: string | null;
    messageCount: number;
    firstSeen: string;
    lastSeen: string;
    /** True when this author is best-guess the current admin themselves
     *  (matched by phone, otherwise first-name fuzzy). The wizard
     *  pre-excludes them from the player list so the admin doesn't
     *  duplicate themselves as a PLAYER alongside their own OWNER
     *  membership. The admin can still un-exclude if they DO want to
     *  appear as a player. */
    isLikelyMe: boolean;
  }>;
}

/**
 * Step 1. Parse an uploaded chat export and return a summary the UI can
 * render. We intentionally don't persist anything at this point — the
 * admin might scrap and re-upload. Expensive LLM analysis happens in a
 * separate action once the admin confirms the player list.
 */
export async function parseChatUpload(fileText: string): Promise<ParsedChatSummary | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  // Cap at ~5MB of text to protect the server; typical 2-year chat for a
  // 14-person group is <2MB.
  const MAX = 5 * 1024 * 1024;
  // Returned, not thrown: Next hides a thrown action's message in
  // production (lib/action-result.ts).
  if (fileText.length > MAX) {
    return refusal(`Chat export too large (${Math.round(fileText.length / 1024 / 1024)}MB). Max 5MB.`);
  }

  const parsed = parseWhatsAppChat(fileText, { recentMessageLimit: 1 });

  // Look up the current admin so we can pre-exclude their own row from
  // the detected players list. Phone wins (E.164 normalised on both
  // sides); first-name fuzzy is the fallback when phone isn't set on
  // the user yet.
  const me = await db.user.findUnique({
    where: { id: session.user.id },
    select: { name: true, phoneNumber: true },
  });
  const meIndex = pickLikelyAdminIndex(parsed, me);

  return summariseForClient(parsed, meIndex);
}

function pickLikelyAdminIndex(
  parsed: ParsedChat,
  me: { name: string | null; phoneNumber: string | null } | null,
): number | null {
  if (!me) return null;

  if (me.phoneNumber) {
    const myDigits = me.phoneNumber.replace(/\D/g, "");
    if (myDigits) {
      for (let i = 0; i < parsed.authors.length; i++) {
        const phone = parsed.authors[i].phone?.replace(/\D/g, "") ?? "";
        // Match suffix to ride out country-code mismatches between
        // stored E.164 and a "0xxx" parsed from the chat.
        if (phone && (phone === myDigits || phone.endsWith(myDigits) || myDigits.endsWith(phone))) {
          return i;
        }
      }
    }
  }

  if (me.name) {
    const myFirst = me.name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (myFirst.length >= 2) {
      for (let i = 0; i < parsed.authors.length; i++) {
        const authorFirst = parsed.authors[i].name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        if (!authorFirst) continue;
        const longer = myFirst.length >= authorFirst.length ? myFirst : authorFirst;
        const shorter = myFirst.length >= authorFirst.length ? authorFirst : myFirst;
        if (longer.startsWith(shorter) && shorter.length >= 2 && longer.length >= 3) {
          return i;
        }
      }
    }
  }

  return null;
}

function summariseForClient(parsed: ParsedChat, meIndex: number | null): ParsedChatSummary {
  return {
    groupName: parsed.groupName,
    firstMessageAt: parsed.firstMessageAt?.toISOString() ?? null,
    lastMessageAt: parsed.lastMessageAt?.toISOString() ?? null,
    totalMessages: parsed.totalMessages,
    authors: parsed.authors.map((a, i) => ({
      name: a.name,
      phone: a.phone,
      messageCount: a.messageCount,
      firstSeen: a.firstSeen.toISOString(),
      lastSeen: a.lastSeen.toISOString(),
      isLikelyMe: i === meIndex,
    })),
  };
}

export interface WizardSubmission {
  orgName: string;
  /** Optional — name (from the player list) of the player who collects
   *  match fees. Resolved to a userId during commit and written to
   *  Organisation.paymentHolderId so the unpaid-tail chase skips them. */
  paymentHolderName?: string;
  players: Array<{
    name: string;
    phone?: string;
    /** Optional seed rating 1-10 the admin sets manually at wizard time.
     *  Lands on this org's `Membership`, never on the player's `User`
     *  row: a player who also turns out at another club keeps two
     *  independent numbers and neither club can move the other's. */
    seedRating?: number;
  }>;
  activity: {
    sportKey: string;
    name: string;
    dayOfWeek: number; // 0-6 (0 = Sunday)
    time: string; // HH:MM, 24h
    venue: string;
    matchDurationMins: number;
  };
}

export interface WizardResult {
  orgId: string;
  slug: string;
  playersCreated: number;
  playersLinkedExisting: number;
  /** Typed numbers that already belong to another account: not attached. */
  playersSkippedExisting: number;
}

/**
 * Step 5. Final commit: create Organisation, seed Sports, create Activity,
 * create Users (+ link to this org as Memberships), set the owner.
 *
 * Transactional so a partial failure doesn't leave a half-built org
 * behind. On conflicting slug the admin gets a clear error and can pick
 * a new name.
 */
export async function createOrgFromWizard(data: WizardSubmission): Promise<WizardResult | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  // Every refusal below is returned, not thrown (Next hides a thrown
  // action's message in production, lib/action-result.ts), and all of
  // them come before the transaction.
  // Self-join (slice 4): with the flag on, a club is created only
  // through the setup form, as a draft. This wizard would make an
  // approved club around the one-club and daily caps.
  if (await selfJoinEnabledForRequest()) return refusal("Please use the club setup form.");
  const userId = session.user.id;

  // Validate inputs cheaply up-front.
  if (!data.orgName || data.orgName.trim().length < 2) {
    return refusal("Organisation name is required");
  }
  // Only a live sport (`LIVE_SPORTS`): the picker shows no other, and the
  // server refuses one sent anyway.
  const preset = isLivePreset(data.activity.sportKey) ? findPreset(data.activity.sportKey) : undefined;
  if (!preset) return refusal("Pick a sport");
  if (data.players.length === 0) {
    return refusal("Add at least one player");
  }
  if (!/^\d{2}:\d{2}$/.test(data.activity.time)) {
    return refusal("Time must be HH:MM");
  }

  const slug = slugify(data.orgName);
  // One minimum for a venue everywhere (activity-update.ts). Left empty it
  // is "TBD", as before; one character is refused, as the edit refuses it.
  const typedVenue = data.activity.venue.trim();
  if (typedVenue.length > 0 && typedVenue.length < VENUE_MIN_LENGTH) return refusal(VENUE_TOO_SHORT);

  const conflict = await db.organisation.findUnique({ where: { slug } });
  if (conflict) {
    return refusal(`"${slug}" is already taken. Pick a different organisation name.`);
  }

  // Pre-resolve phone numbers to existing users so we don't create dupes.
  const normalisedPlayers = data.players.map((p) => ({
    name: p.name.trim(),
    phone: p.phone ? normalisePhone(p.phone) : null,
    seedRating: p.seedRating ?? null,
  }));

  const existingByPhone = new Map<string, { id: string; name: string | null }>();
  const phonesToLookup = normalisedPlayers
    .map((p) => p.phone)
    .filter((p): p is string => !!p);
  if (phonesToLookup.length > 0) {
    const found = await db.user.findMany({
      where: { phoneNumber: { in: phonesToLookup } },
      select: { id: true, name: true, phoneNumber: true },
    });
    for (const u of found) {
      if (u.phoneNumber) existingByPhone.set(u.phoneNumber, { id: u.id, name: u.name });
    }
  }

  let playersCreated = 0;
  let playersLinkedExisting = 0;
  let playersSkippedExisting = 0;

  const result = await db.$transaction(
    async (tx) => {
      // 1. Org + owner membership.
      const org = await tx.organisation.create({
        data: {
          name: data.orgName.trim(),
          slug,
          ...newClubQuietHoursFields(),
          memberships: {
            create: { userId, role: "OWNER" },
          },
        },
      });

      // 2. Sport row from preset.
      const sport = await tx.sport.create({
        data: {
          orgId: org.id,
          name: preset.name,
          preset: preset.key,
          playersPerTeam: preset.playersPerTeam,
          positions: [...preset.positions],
          teamLabels: [...preset.teamLabels],
          mvpLabel: preset.mvpLabel,
          balancingStrategy: preset.balancingStrategy,
          positionComposition: preset.positionComposition
            ? (preset.positionComposition as Record<string, number>)
            : undefined,
        },
      });

      // 3. Activity.
      await tx.activity.create({
        data: {
          orgId: org.id,
          sportId: sport.id,
          name: data.activity.name.trim() || preset.name,
          dayOfWeek: data.activity.dayOfWeek,
          time: data.activity.time,
          venue: data.activity.venue.trim() || "TBD",
          matchDurationMins: data.activity.matchDurationMins || 60,
          // Leave deadline/rating window defaults to their schema values.
        },
      });

      // 4. Players → Users + Memberships. Reuse existing phone-matched
      //    users if we found any, otherwise create synthetic entries the
      //    player can claim later.
      for (const p of normalisedPlayers) {
        if (!p.name) continue;

        let player = p.phone ? existingByPhone.get(p.phone) : undefined;
        // A typed number that already belongs to somebody else's account
        // is NOT attached to the new club (2026-10-18, see
        // src/lib/player-account-guard.ts): a number is a sign-in, and an
        // organiser typing it proves nothing about who holds it. That
        // player joins through the club's WhatsApp group instead. The
        // organiser's own number is still theirs to list.
        if (player && player.id !== userId) {
          playersSkippedExisting += 1;
          continue;
        }
        if (!player) {
          const emailSlug = p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "player";
          const user = await tx.user.create({
            data: {
              name: p.name,
              email: `onboarding+${emailSlug}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@matchtime.local`,
              phoneNumber: p.phone,
              onboarded: false,
              isActive: true,
            },
          });
          player = { id: user.id, name: user.name };
          playersCreated += 1;
        } else {
          // An EXISTING user here is somebody who already plays
          // somewhere else: we found them by phone number, across every
          // org. The old code nudged their global `User.seedRating` when
          // it was blank, which let a club being set up today write the
          // number another club's balancer reads. The seed this admin
          // typed is their club's opinion and goes on their club's
          // membership, below, with everybody else's.
          playersLinkedExisting += 1;
        }

        // The current admin's userId can show up as a player too, and
        // they already have an OWNER membership created with the org. A
        // second PLAYER row for the same (user, org) pair would break
        // the @@unique, so seed the row they already have and move on
        // rather than dropping the number they typed for themselves.
        if (player.id === userId) {
          if (p.seedRating != null) {
            await tx.membership.update({
              where: { userId_orgId: { userId, orgId: org.id } },
              data: { seedRating: p.seedRating },
            });
          }
          continue;
        }

        await tx.membership.upsert({
          where: { userId_orgId: { userId: player.id, orgId: org.id } },
          create: {
            userId: player.id,
            orgId: org.id,
            role: "PLAYER",
            // Null when the admin left the box blank, which is the
            // correct "this club has no opinion yet" state, not a 6.
            seedRating: p.seedRating,
          },
          update: p.seedRating != null ? { seedRating: p.seedRating } : {},
        });
      }

      // Resolve paymentHolderName → userId (if the admin picked one
      // in the Insights step). Case-insensitive match against the
      // player list we just committed.
      let paymentHolderId: string | null = null;
      if (data.paymentHolderName) {
        const want = data.paymentHolderName.trim().toLowerCase();
        const matchUser = await tx.user.findFirst({
          where: {
            memberships: { some: { orgId: org.id, leftAt: null } },
          },
          select: { id: true, name: true },
        }).then(async () => {
          // Broader look: any member whose name case-insensitively matches.
          const memberships = await tx.membership.findMany({
            where: { orgId: org.id, leftAt: null },
            include: { user: { select: { id: true, name: true } } },
          });
          return memberships.find(
            (m) => (m.user.name ?? "").toLowerCase() === want,
          )?.user;
        });
        if (matchUser) paymentHolderId = matchUser.id;
      }
      if (paymentHolderId) {
        await tx.organisation.update({
          where: { id: org.id },
          data: { paymentHolderId },
        });
      }

      return { orgId: org.id, slug: org.slug };
    },
    { timeout: 30_000 },
  );

  await setCurrentOrgId(result.orgId);
  // Venue location: looked up after the response, never part of the save.
  await scheduleVenueResolveForOrg(result.orgId);
  revalidatePath("/");
  return { ...result, playersCreated, playersLinkedExisting, playersSkippedExisting };
}

function slugify(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

/** Presets exposed to the client for the activity-picker step: live ones only. */
export async function listSportPresets() {
  return liveSportPresets().map((p) => ({
    key: p.key,
    name: p.name,
    playersPerTeam: p.playersPerTeam,
  }));
}

/**
 * Step 3. Optional LLM analysis — reads the chat text (client sends the
 * same file contents back) and returns per-player position + seed rating
 * suggestions with evidence, plus a best-guess schedule.
 *
 * Isolated from the main flow: if this fails, the wizard still works
 * with the manual defaults. Nothing is persisted yet.
 */
export async function analyzeOnboardingChat(
  fileText: string,
  sportKey: string,
  candidateNames: string[],
): Promise<OnboardingAnalysis | null> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  // Self-join on: the wizard is closed (see createOrgFromWizard), and a
  // signed-up organiser whose club nobody has approved must not reach a
  // model through it. No analysis, no spend; the wizard's manual
  // defaults are what null already means.
  if (await selfJoinEnabledForRequest()) return null;
  if (fileText.length > 5 * 1024 * 1024) {
    throw new Error("Chat export too large");
  }
  const preset = isLivePreset(sportKey) ? findPreset(sportKey) : undefined;
  if (!preset) throw new Error("Unknown sport");

  const parsed = parseWhatsAppChat(fileText, { recentMessageLimit: 15_000 });
  // No club exists yet: the analysis is spent from this user's own
  // pre-club allowance (`PRE_CLUB_CAP_USD`, lib/ai-budget.ts). At the cap it
  // returns null, and the wizard carries on with the manual defaults.
  return withOrgAiBudget(onboardingUserKey(session.user.id), () =>
    analyzeForOnboarding({
      parsed,
      sportName: preset.name,
      validPositions: [...preset.positions],
      candidateNames,
    }),
  );
}
