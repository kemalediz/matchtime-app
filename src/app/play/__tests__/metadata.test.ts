/**
 * /play's own link preview (2026-11-03), as the page and the /play layout
 * export it: player words, the page's own URL with the code it was opened
 * with, never the organisers' homepage card it used to inherit.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/pool/growth", () => ({ poolInvitedByName: vi.fn() }));
const gate = vi.hoisted(() => ({ paused: false }));
vi.mock("@/lib/pool/flags-page", () => ({ signupGoesOnEarlyListForPage: vi.fn(), poolSignupPausedForPage: vi.fn(async () => gate.paused) }));
vi.mock("@/lib/pool/switch-env", async () => {
  const { poolSwitchEnv } = await import("@/lib/pool/flags");
  return { poolEnvForRequest: vi.fn(async () => poolSwitchEnv(true)) };
});
const loadCampaignGameCard = vi.fn();
vi.mock("@/lib/pool/campaign-game-line-loader", () => ({
  loadCampaignGame: vi.fn(async () => null),
  loadCampaignGameCard: (...a: unknown[]) => loadCampaignGameCard(...a),
}));
vi.mock("../play-signup", () => ({ PlaySignup: () => null }));
vi.mock("../funnel-beacon", () => ({ PoolFunnelBeacon: () => null }));
vi.mock("@/lib/pool/staff-request", () => ({ isPoolStaffSession: async () => false }));

import { SITE_META } from "@/components/landing/landing-content";
import { poolPageCopy } from "@/lib/pool/page-copy";
import { poolLinkPreviewCopy } from "@/lib/i18n/pool-link-preview";
import { POOL_CAMPAIGN_SOURCES } from "@/lib/pool/vocab";
import { POOL_CAMPAIGN_OWNER_SOURCES } from "@/lib/pool/growth-rules";
import { generateMetadata } from "../page";
import { metadata as layoutMetadata } from "../layout";

const EN = { ...poolPageCopy("en"), share: poolLinkPreviewCopy("en") };
const meta = (q: Record<string, string>) => generateMetadata({ searchParams: Promise.resolve(q) });

describe("/play's metadata", () => {
  it("plain /play: the player title and description, og:url /play", async () => {
    const m = await meta({});
    expect(m.title).toBe(EN.title);
    expect(m.description).toBe(EN.description);
    expect(m.openGraph).toMatchObject({ title: EN.share.title, description: EN.share.description, url: "/play" });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: EN.share.title });
    expect(m.alternates).toEqual({ canonical: "/play" });
  });

  it("a campaign link: og:url keeps the code, read as the page reads it", async () => {
    expect((await meta({ src: "FB-Sutton" })).openGraph).toMatchObject({ url: "/play?src=fb-sutton" });
    expect((await meta({ c: "nd-cheam" })).openGraph).toMatchObject({ url: "/play?src=nd-cheam" });
  });

  it("Nextdoor's rewritten link (?nd, 2026-11-15) reads as src=nd", async () => {
    expect((await meta({ nd: "" })).openGraph).toMatchObject({ url: "/play?src=nd" });
  });

  it("a code the page would ignore is dropped from og:url", async () => {
    expect((await meta({ src: "not a code!" })).openGraph).toMatchObject({ url: "/play" });
  });

  it("never the homepage's card", async () => {
    const s = JSON.stringify(await meta({ src: "fb-sutton" }));
    expect(s).not.toContain(SITE_META.title);
    expect(s).not.toContain(SITE_META.ogDescription);
  });
});

describe("a post about one game (?g=, 2026-11-29): the card names that game", () => {
  const CARD = {
    title: "Tuesday 7-a-side in Sutton, first game free",
    description: "Tue 1 Dec, 9:30pm at Goals North Cheam. 3 places open. Sign up free and MatchTime can offer you a place on WhatsApp.",
    headline: "Tuesday 7-a-side in Sutton",
    lines: ["Tue 1 Dec, 9:30pm", "Goals North Cheam"],
    imageBadge: "First game free",
    imageAlt: "MatchTime: Tuesday 7-a-side in Sutton, first game free. Tue 1 Dec, 9:30pm at Goals North Cheam.",
  };
  const G = "1a2b3c4d";
  const reset = (card: typeof CARD | null) => {
    gate.paused = false;
    loadCampaignGameCard.mockReset();
    loadCampaignGameCard.mockResolvedValue(card);
  };

  it("the game's title, description and picture; og:url keeps src and g, so Facebook keys a fresh card on it", async () => {
    reset(CARD);
    const m = await meta({ src: "FB1", g: G.toUpperCase() });
    expect(loadCampaignGameCard).toHaveBeenCalledWith("fb1", G, { env: expect.objectContaining({ MT_POOL_OPEN: "1" }) });
    expect(m.title).toBe(EN.title);
    expect(m.openGraph).toMatchObject({ title: CARD.title, description: CARD.description, url: `/play?src=fb1&g=${G}` });
    expect(m.openGraph?.images).toEqual([{ url: `/play/game-image?src=fb1&g=${G}`, width: 1200, height: 630, alt: CARD.imageAlt }]);
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: CARD.title, description: CARD.description, images: [{ url: `/play/game-image?src=fb1&g=${G}`, alt: CARD.imageAlt }] });
    expect(m.alternates).toEqual({ canonical: "/play" });
  });

  it("no card for that game (past, cancelled, full, unknown): the generic card, the file picture, og:url still the link itself", async () => {
    reset(null);
    const m = await meta({ src: "fb1", g: G });
    expect(m.openGraph).toMatchObject({ title: EN.share.title, description: EN.share.description, url: `/play?src=fb1&g=${G}` });
    expect(m.openGraph).not.toHaveProperty("images");
    expect(m.twitter).not.toHaveProperty("images");
  });

  it("sign-ups paused: the generic card, the game not even looked up", async () => {
    reset(CARD);
    gate.paused = true;
    const m = await meta({ src: "fb1", g: G });
    expect(loadCampaignGameCard).not.toHaveBeenCalled();
    expect(m.openGraph).toMatchObject({ title: EN.share.title });
    gate.paused = false;
  });

  it("no g, or a malformed one: generic, no lookup, and a malformed g is dropped from og:url", async () => {
    reset(CARD);
    expect((await meta({ src: "fb1" })).openGraph).toMatchObject({ title: EN.share.title, url: "/play?src=fb1" });
    expect((await meta({ src: "fb1", g: "not-a-code" })).openGraph).toMatchObject({ title: EN.share.title, url: "/play?src=fb1" });
    expect(loadCampaignGameCard).not.toHaveBeenCalled();
  });

  it("g without a game code that sells a game: generic, no lookup", async () => {
    reset(CARD);
    expect((await meta({ g: G })).openGraph).toMatchObject({ title: EN.share.title });
    expect((await meta({ src: "site-hero", g: G })).openGraph).toMatchObject({ title: EN.share.title });
    expect(loadCampaignGameCard).not.toHaveBeenCalled();
  });

  it("a lookup that fails: the generic card, never an error page", async () => {
    reset(null);
    loadCampaignGameCard.mockRejectedValue(new Error("db down"));
    expect((await meta({ src: "fb1", g: G })).openGraph).toMatchObject({ title: EN.share.title });
  });
});

describe("every /play page (friend link, partner invite, offer) shares the player preview", () => {
  it("the /play layout's Open Graph and Twitter are the player's, with no og:url and no homepage canonical", () => {
    expect(layoutMetadata.openGraph).toMatchObject({ title: EN.share.title, description: EN.share.description });
    expect(layoutMetadata.openGraph).not.toHaveProperty("url");
    expect(layoutMetadata.twitter).toMatchObject({ title: EN.share.title });
    expect(layoutMetadata.alternates).toEqual({ canonical: null });
  });
});

describe("campaign sources", () => {
  it("Facebook and Nextdoor are sources the owner can pick", () => {
    expect(POOL_CAMPAIGN_SOURCES).toEqual(expect.arrayContaining(["facebook", "nextdoor"]));
    expect(POOL_CAMPAIGN_OWNER_SOURCES).toEqual(expect.arrayContaining(["facebook", "nextdoor"]));
    expect(POOL_CAMPAIGN_OWNER_SOURCES).not.toContain("club");
  });
});
