/**
 * A STRANGER'S DM GETS ONE WELCOME (Kemal, 14 Dec 2026, T606 part B).
 *
 * Someone who is in no club (no live membership, ordinary or guest), not on
 * the player list (no profile in any status, no pending sign-up for his
 * number), never asked for a web sign-up code, not a User who was never in
 * a club, not mid club connect or setup, and whose LID no such record
 * knows, writes to MatchTime privately (review item 6: when unsure, silence).
 * Until now his DM ended in silence (`inbound-dm.ts`: "unknown-sender",
 * and for a User with nothing, "no-open-survey" / "qa-no-org-or-phone").
 * Now he gets ONE short welcome: what the free player list is, how it
 * works, and the join link `/play?src=dm`.
 *
 * Only while the pool's master switch is on (`flags.ts`
 * `isPoolOffersEnabled`, resolved for the request): off, or unread, the DM
 * ends in silence exactly as before (review item 5).
 *
 * Decided on FACTS only, whatever he wrote: no classification, no model.
 * The rules are `stranger-welcome-rules.ts`. At most one per number per
 * rolling 7 days: the SentNotification key and the platform job are
 * written in ONE transaction, so a refused job claims nothing and two
 * racing requests send one welcome. Queued on the platform channel, as an
 * answer on the channel he wrote on.
 *
 * Called only from the silent endings of `inbound-dm.ts`; every handler
 * ahead of them has already had its turn.
 */
import { db } from "../db";
import { appUrl } from "../app-url";
import { matchtimeOwnNumbers } from "../club-connect";
import { lidDigits } from "../connect-dm-rules";
import { PlatformDmRefused, queuePlatformDm, type PlatformDmClient, type PlatformDmPurpose } from "../platform-jobs";
import { isPoolOffersEnabled } from "./flags";

/** The channel he wrote on (only `send-channel.ts` and its allowlist import it). */
type SendChannel = NonNullable<Parameters<typeof queuePlatformDm>[0]["replyTo"]>;
import type { Lang } from "../i18n/lang";
import {
  STRANGER_WELCOME_KIND,
  decideStrangerWelcome,
  isStranger,
  strangerWelcomeAddress,
  strangerWelcomeKeyPrefix,
  strangerWelcomeLang,
  strangerWelcomeText,
} from "./stranger-welcome-rules";

/** The platform DM purpose: any number (a stranger may have no User), an
 *  answer to his own DM. Registered in `platform-jobs.ts` and `send-channel.ts`. */
const STRANGER_WELCOME_PURPOSE: PlatformDmPurpose = "stranger-welcome";

/** Where the welcome sends him: the /play sign-up, attributed to "dm". */
export const STRANGER_WELCOME_PATH = "/play?src=dm";

export type StrangerWelcomeOutcome =
  | { queued: true; lang: Lang }
  | {
      queued: false;
      why: "pool-off" | "no-phone" | "not-a-person" | "own-number" | "unsure" | "not-a-stranger" | "welcomed-recently" | "refused" | "not-queued";
    };

export async function welcomeStrangerOnce(args: {
  phone?: string | null;
  senderAltPhone?: string | null;
  /** The envelope's LID, when it carried one. */
  senderLid?: string | null;
  /** The sender's User when the pipeline resolved one. */
  userId?: string | null;
  /** The channel the DM came in on: the welcome answers on it. */
  channel: SendChannel;
  /** The pool switch for this request (`poolEnvForApiRequest`). */
  env?: Record<string, string | undefined>;
  now?: Date;
}): Promise<StrangerWelcomeOutcome> {
  const now = args.now ?? new Date();
  if (!isPoolOffersEnabled(args.env)) return { queued: false, why: "pool-off" };
  const address = strangerWelcomeAddress({
    phone: args.phone,
    altPhone: args.senderAltPhone,
    lid: args.senderLid,
    botNumbers: matchtimeOwnNumbers(),
  });
  if (!address.ok) return { queued: false, why: address.why };

  const { digits, numbers } = address;
  const plus = numbers.map((n) => `+${n}`);
  const users = await db.user.findMany({
    where: { OR: [{ phoneNumber: { in: plus } }, ...(args.userId ? [{ id: args.userId }] : [])] },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  // A user named by the pipeline but missing from the table: unsure, silence.
  if (args.userId && !ids.includes(args.userId)) return { queued: false, why: "unsure" };
  const lid = lidDigits(args.senderLid);
  const [everMemberships, poolProfiles, connects, setups, signUpCodes, lidConnects, lidGroups] = await Promise.all([
    ids.length ? db.membership.findMany({ where: { userId: { in: ids } }, select: { userId: true, leftAt: true } }) : [],
    db.poolProfile.count({ where: { OR: [...(ids.length ? [{ userId: { in: ids } }] : []), { claimPhone: { in: numbers } }] } }),
    db.clubConnect.count({ where: { OR: [...(ids.length ? [{ userId: { in: ids } }] : []), { phone: { in: numbers } }] } }),
    db.onboardingSession.count({ where: { OR: [{ addedByPhone: { in: [...plus, ...numbers] } }, ...(ids.length ? [{ adminUserId: { in: ids } }] : [])] } }),
    db.phoneOtp.count({ where: { phone: { in: numbers } } }),
    lid ? db.clubConnect.count({ where: { OR: [{ dmLid: { in: [lid] } }, { addedByLid: { in: [lid] } }] } }) : 0,
    lid ? db.unsolicitedGroup.count({ where: { addedByLid: { in: [lid] } } }) : 0,
  ]);
  const everIn = new Set(everMemberships.map((m) => m.userId));
  const facts = {
    liveMemberships: everMemberships.filter((m) => m.leftAt === null).length,
    poolProfiles,
    organiserRecords: connects + setups,
    signUpCodes,
    usersNeverInAClub: ids.filter((id) => !everIn.has(id)).length,
    aliasMatches: lidConnects + lidGroups,
  };
  if (!isStranger(facts)) return { queued: false, why: "not-a-stranger" };

  const newest = await db.sentNotification.findFirst({
    where: { kind: STRANGER_WELCOME_KIND, key: { startsWith: strangerWelcomeKeyPrefix(digits) } },
    orderBy: { createdAt: "desc" },
    select: { key: true, createdAt: true },
  });
  const decision = decideStrangerWelcome({ digits, newest, now });
  if (!decision.send) return { queued: false, why: decision.why };

  const lang = strangerWelcomeLang(digits);
  const text = strangerWelcomeText(lang, appUrl(STRANGER_WELCOME_PATH));
  try {
    const job = await db.$transaction(async (tx) => {
      await tx.sentNotification.create({ data: { key: decision.key, kind: STRANGER_WELCOME_KIND } });
      return queuePlatformDm({
        phone: digits,
        text,
        purpose: STRANGER_WELCOME_PURPOSE,
        replyTo: args.channel,
        client: tx as unknown as PlatformDmClient,
      });
    });
    if (!job?.id) return { queued: false, why: "not-queued" };
    console.log(`[stranger-welcome] queued for ${digits} (${lang})`);
    return { queued: true, lang };
  } catch (err) {
    if (err instanceof PlatformDmRefused) {
      console.warn(`[stranger-welcome] refused for ${digits}: ${err.code}`);
      return { queued: false, why: "refused" };
    }
    // The key was claimed by a racing request: one welcome, already queued.
    if ((err as { code?: string } | null)?.code === "P2002") return { queued: false, why: "welcomed-recently" };
    throw err;
  }
}
