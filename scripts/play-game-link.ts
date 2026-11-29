/**
 * THE /play LINK FOR A POST ABOUT ONE GAME (2026-11-29).
 *
 *   npx tsx scripts/play-game-link.ts <matchId> [src]          # the URL, no database
 *   npx tsx scripts/play-game-link.ts <matchId> [src] --card   # and the card as it renders now
 *
 * `src` is the post's campaign code (default fb1; fb, fb2 and nd sell the
 * same game, see `src/lib/pool/campaign-game-line.ts`). The URL is
 * https://matchtime.ai/play?src=<src>&g=<game code>, the game code being
 * `gameShareCode(matchId)` (`src/lib/pool/game-share-code.ts`): 8 hex
 * characters of a hash, never the match id itself. How it renders:
 * MDs/play-game-links.md.
 *
 * `--card` reads the database at DATABASE_URL (a handful of small SELECTs,
 * read only, no writes, no messages) through the same loader /play uses,
 * with the pool switch as the platform row has it, and prints the title,
 * description and picture words, or says the generic card shows. No model:
 * $0.
 */
import "dotenv/config";
import { gameShareCode } from "../src/lib/pool/game-share-code";

const SITE = "https://matchtime.ai";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const withCard = args.includes("--card");
  const [matchId, src = "fb1"] = args.filter((a) => a !== "--card");
  if (!matchId) {
    console.error("usage: npx tsx scripts/play-game-link.ts <matchId> [src] [--card]");
    process.exit(1);
  }
  const g = gameShareCode(matchId);
  const q = new URLSearchParams({ src, g });
  console.log(`${SITE}/play?${q}`);
  if (!withCard) return;

  const { loadCampaignGameCard } = await import("../src/lib/pool/campaign-game-line-loader");
  const { resolvePoolEnv } = await import("../src/lib/pool/switch-env");
  const env = await resolvePoolEnv(undefined);
  const card = await loadCampaignGameCard(src, g, { env });
  if (!card) {
    console.log("\nNo card for this game right now (not the campaign's next game, past, cancelled, full, past its cut-off, or the pool closed): the generic card shows.");
    return;
  }
  console.log(`\nog:title        ${card.title}`);
  console.log(`og:description  ${card.description}`);
  console.log(`picture         ${card.headline} | ${card.lines.join(" | ")} | [${card.imageBadge}]`);
  console.log(`picture URL     ${SITE}/play/game-image?${q}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
