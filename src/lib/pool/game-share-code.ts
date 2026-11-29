/**
 * THE SHORT CODE OF ONE GAME ON A /play LINK (2026-11-29). SERVER ONLY.
 *
 * A Facebook or Nextdoor post about one match links to
 * `/play?src=fb1&g=<code>`, and /play's link preview names that match
 * (`campaign-game-card.ts`). The code is the first 8 hex characters of a
 * SHA-256 of the match id, so the database id never appears in a public
 * URL, nothing is stored, and the code never expires: it is resolved by
 * hashing the one match it could be (the campaign club's next game) and
 * comparing. A code for any other match (last week's, an unknown one)
 * simply matches nothing. 32 bits against one candidate: no collisions to
 * worry about.
 *
 * To make a link: `npx tsx scripts/play-game-link.ts <matchId> [src]`
 * (MDs/play-game-links.md).
 */
import { createHash } from "node:crypto";

const SALT = "matchtime:play-game:";
const CODE_RE = /^[0-9a-f]{8}$/;

export function gameShareCode(matchId: string): string {
  return createHash("sha256").update(SALT + matchId).digest("hex").slice(0, 8);
}

/** The `g` a /play URL carries, or null when it has none or a malformed one. */
export function readGameShareCode(params: Record<string, unknown>): string | null {
  const g = typeof params.g === "string" ? params.g.trim().toLowerCase() : "";
  return CODE_RE.test(g) ? g : null;
}
