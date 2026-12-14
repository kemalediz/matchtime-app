import type { Metadata } from "next";
import { poolLinkPreviewCopy } from "@/lib/i18n/pool-link-preview";
import { signupGoesOnEarlyList } from "@/lib/pool/flags";
import { poolSignupPausedForPage } from "@/lib/pool/flags-page";
import { poolEnvForRequest } from "@/lib/pool/switch-env";
import { poolInvitedByName } from "@/lib/pool/growth";
import { loadCampaignGame, loadCampaignGameCard } from "@/lib/pool/campaign-game-line-loader";
import type { CampaignGameCard } from "@/lib/pool/campaign-game-card";
import { campaignGameClub } from "@/lib/pool/campaign-game-line";
import { readGameShareCode } from "@/lib/pool/game-share-code";
import { poolPageCopy } from "@/lib/pool/page-copy";
import { readSignupSource } from "@/lib/pool/profile-fields";
import { poolGameImagePath, poolPlaySharePath, poolShareMetadata } from "@/lib/pool/share-meta";
import { isPoolStaffSession } from "@/lib/pool/staff-request";
import { PlaySignup } from "./play-signup";
import { PoolFunnelBeacon } from "./funnel-beacon";

/**
 * /play: join the local player pool (slice L2). Public. The session is
 * read only to show MatchTime staff the "This is a test sign-up" tick
 * (round 4 of #607); nothing about it reaches the page otherwise. Never the
 * MatchTime number: that comes back only in the sign-up
 * route's answer (src/app/api/play/signup/route.ts). The page is English
 * only (2026-11-02): no switch, no language field. `?src=` (a campaign,
 * `?c=` too; a bare `?nd` is `src=nd`, as Nextdoor rewrites the link) and
 * `?ref=` (a friend's share code) are read here (`readSignupSource`) and
 * sent with the form.
 *
 * Its link preview (2026-11-03) is the player's, with og:url the link it
 * was opened with (`share-meta.ts`). Each visit, and the first touch of the
 * form, is counted per code by the beacon wrapped round the form
 * (`funnel-beacon.tsx`).
 *
 * A post about ONE game (2026-11-29) adds `&g=<game code>`
 * (`game-share-code.ts`, MDs/play-game-links.md): then the link preview
 * names that game, with its own picture (`game-image/route.tsx`), while it
 * is the line's own next game and still open; otherwise the generic card.
 * `g` changes only the metadata: the page, the beacon and the sign-up's
 * source code are exactly as without it.
 *
 * A Facebook, Nextdoor or newsletter link (`?src=fb`, `fb1`, `fb2`, `nd`,
 * `sng`, `sc`) names the
 * game its post sells at the top, while that game has a place, with the
 * club's first-game-free offer under it when the club has one
 * (`campaign-game-line.ts`). Not while sign-ups are paused: then the game
 * is not loaded at all. Nor while no ask could go out for the club (the
 * pool switch, 2026-11-16): the switch is resolved once per render
 * (`poolEnvForRequest`, its test cookie honoured only under MT_TEST_MODE=1)
 * and decides both the game line and the early-list note.
 */
const en = poolPageCopy("en");

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ searchParams }: Search): Promise<Metadata> {
  const params = await searchParams;
  const source = readSignupSource(params);
  const gameCode = readGameShareCode(params);
  const card = await gameCardFor(source.campaignCode, gameCode);
  const url = poolPlaySharePath(source, gameCode);
  return {
    title: en.title,
    description: en.description,
    ...(card && source.campaignCode && gameCode
      ? poolShareMetadata(card, { url, image: poolGameImagePath(source.campaignCode, gameCode) })
      : poolShareMetadata(poolLinkPreviewCopy("en"), { url })),
  };
}

/**
 * One game's link preview card (2026-11-29) for a post's `?src=fb1&g=<game
 * code>` (`campaign-game-card.ts`), or null for the generic card: no g, a
 * code that sells no game, sign-ups paused (the page names no game then
 * either), or any game that is not the line's own next game, still open.
 * A failure is the generic card, never an error page.
 */
async function gameCardFor(campaignCode: string | null, gameCode: string | null): Promise<CampaignGameCard | null> {
  if (!gameCode || !campaignGameClub(campaignCode)) return null;
  try {
    const [paused, env] = await Promise.all([poolSignupPausedForPage(), poolEnvForRequest()]);
    if (paused) return null;
    return await loadCampaignGameCard(campaignCode, gameCode, { env });
  } catch {
    return null;
  }
}

export default async function PlayPage({ searchParams }: Search) {
  const source = readSignupSource(await searchParams);
  // A MatchTime staff session sees the test sign-up tick (round 4 of #607).
  const [paused, poolEnv, staffSession] = await Promise.all([poolSignupPausedForPage(), poolEnvForRequest(), isPoolStaffSession()]);
  // Paused: no form, so no game to name; the game is not even loaded.
  const [invitedBy, game] = await Promise.all([
    poolInvitedByName(source.referralCode).catch(() => null),
    paused ? null : loadCampaignGame(source.campaignCode, "en", { env: poolEnv }).catch(() => null),
  ]);
  return (
    <PoolFunnelBeacon src={source.campaignCode} refCode={source.referralCode}>
      <PlaySignup
        source={source}
        paused={paused}
        invitedBy={invitedBy}
        gameLine={game?.line ?? null}
        gameOffer={game?.offer ?? null}
        earlyList={signupGoesOnEarlyList(poolEnv)}
        staffSession={staffSession}
      />
    </PoolFunnelBeacon>
  );
}
