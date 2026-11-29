/**
 * The picture under a shared /play link (2026-11-03), 1200x630, for
 * Facebook, Nextdoor, WhatsApp and X (`twitter-image.tsx` is this one).
 * Player-facing and plain: the headline and "Free to join", no prices and
 * nothing for organisers. The words are `pool-link-preview`'s, in English
 * as /play is. Generated once at build time (no request data). Drawn by
 * `share-picture.tsx`; a post about one game has its own picture instead
 * (`game-image/route.tsx`).
 */
import { poolLinkPreviewCopy } from "@/lib/i18n/pool-link-preview";
import { SHARE_IMAGE } from "@/lib/pool/share-image-layout";
import { renderSharePicture } from "./share-picture";

const copy = poolLinkPreviewCopy("en");

export const alt = copy.imageAlt;
export const size = { width: SHARE_IMAGE.width, height: SHARE_IMAGE.height };
export const contentType = "image/png";

export default function Image() {
  return renderSharePicture({ headline: copy.title, badge: copy.imageBadge });
}
