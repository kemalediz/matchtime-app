/**
 * One game's picture under a post's /play?src=fb1&g=<code> link
 * (2026-11-29), checked on the pixels of the real PNG like the generic one
 * (`opengraph-image.test.ts`): every word inside the centred safe area that
 * survives Facebook's square crop. The route draws the game only while the
 * loader has a card for it, else the generic picture, and never with the
 * year-long cache ImageResponse sets by default. No database, no model: $0.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { SHARE_IMAGE, SHARE_IMAGE_SAFE_AREA as SAFE } from "@/lib/pool/share-image-layout";

const loadCampaignGameCard = vi.fn();
vi.mock("@/lib/pool/campaign-game-line-loader", () => ({ loadCampaignGameCard: (...a: unknown[]) => loadCampaignGameCard(...a) }));
const gate = vi.hoisted(() => ({ paused: false }));
vi.mock("@/lib/pool/flags-page", () => ({ poolSignupPausedForPage: vi.fn(async () => gate.paused) }));
vi.mock("@/lib/pool/switch-env", async () => {
  const { poolSwitchEnv } = await import("@/lib/pool/flags");
  return { poolEnvForRequest: vi.fn(async () => poolSwitchEnv(true)) };
});

import { GET } from "../game-image/route";
import { renderSharePicture } from "../share-picture";

const CARD = {
  title: "Tuesday 7-a-side in Sutton, first game free",
  description: "",
  headline: "Tuesday 7-a-side in Sutton",
  lines: ["Tue 1 Dec, 9:30pm", "Goals North Cheam"],
  imageBadge: "First game free",
  imageAlt: "",
};
const G = "1a2b3c4d";

const isInk = (r: number, g: number, b: number) => Math.min(r, g, b) >= 170 || (g >= 150 && r <= 120 && b <= 140);

async function pixels(res: Response) {
  const png = Buffer.from(await res.arrayBuffer());
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

async function inkBox(res: Response) {
  const img = await pixels(res);
  let minY = Infinity;
  let maxY = -Infinity;
  let ink = 0;
  const outside: Array<[number, number]> = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * img.channels;
      if (!isInk(img.data[i], img.data[i + 1], img.data[i + 2])) continue;
      ink++;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      if (x < SAFE.left || x >= SAFE.right || y < SAFE.top || y >= SAFE.bottom) outside.push([x, y]);
    }
  }
  return { width: img.width, height: img.height, outside, ink, minY, maxY };
}

beforeEach(() => {
  gate.paused = false;
  loadCampaignGameCard.mockReset();
});

describe("one game's picture", () => {
  it("the game's words, all inside the safe area, 1200 x 630", { timeout: 30_000 }, async () => {
    const box = await inkBox(await renderSharePicture({ headline: CARD.headline, lines: CARD.lines, badge: CARD.imageBadge }));
    expect([box.width, box.height]).toEqual([SHARE_IMAGE.width, SHARE_IMAGE.height]);
    expect(box.outside.slice(0, 5)).toEqual([]);
    expect(box.maxY - box.minY).toBeGreaterThanOrEqual(380);
  });

  it("a long venue and Turkish words still fit the safe area", { timeout: 30_000 }, async () => {
    const box = await inkBox(
      await renderSharePicture({ headline: "Sutton, Çarşamba 11'e 11 maçı", lines: ["30 Aralık Çarşamba, 21:30", "Goals North Cheam Sports Centre"], badge: "İlk maç ücretsiz" }),
    );
    expect(box.outside.slice(0, 5)).toEqual([]);
  });
});

describe("the route", () => {
  it("draws the loader's card for src and g, with a short cache", { timeout: 30_000 }, async () => {
    loadCampaignGameCard.mockResolvedValue(CARD);
    const res = await GET(new Request(`https://matchtime.ai/play/game-image?src=FB1&g=${G}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=300");
    expect(loadCampaignGameCard).toHaveBeenCalledWith("fb1", G, { env: expect.objectContaining({ MT_POOL_OPEN: "1" }) });
  });

  it("no card (past, cancelled, full, unknown), no g, a code with no game, paused, or a failure: the generic picture", { timeout: 60_000 }, async () => {
    const generic = await GET(new Request("https://matchtime.ai/play/game-image"));
    const genericInk = (await inkBox(generic)).ink;
    expect(loadCampaignGameCard).not.toHaveBeenCalled();

    loadCampaignGameCard.mockResolvedValue(null);
    expect((await inkBox(await GET(new Request(`https://matchtime.ai/play/game-image?src=fb1&g=${G}`)))).ink).toBe(genericInk);

    loadCampaignGameCard.mockResolvedValue(CARD);
    expect((await inkBox(await GET(new Request(`https://matchtime.ai/play/game-image?src=site-hero&g=${G}`)))).ink).toBe(genericInk);
    gate.paused = true;
    expect((await inkBox(await GET(new Request(`https://matchtime.ai/play/game-image?src=fb1&g=${G}`)))).ink).toBe(genericInk);
    gate.paused = false;
    loadCampaignGameCard.mockRejectedValue(new Error("db down"));
    const failed = await GET(new Request(`https://matchtime.ai/play/game-image?src=fb1&g=${G}`));
    expect(failed.status).toBe(200);
    expect((await inkBox(failed)).ink).toBe(genericInk);

    // And the game's picture is not the generic one.
    loadCampaignGameCard.mockResolvedValue(CARD);
    expect((await inkBox(await GET(new Request(`https://matchtime.ai/play/game-image?src=fb1&g=${G}`)))).ink).not.toBe(genericInk);
  });
});
