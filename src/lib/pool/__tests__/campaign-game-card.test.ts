/**
 * THE LINK PREVIEW CARD OF ONE GAME (2026-11-29). A Facebook or Nextdoor
 * post links to /play?src=fb1&g=<game code>; the card under the post names
 * that match: weekday, format, area, date, time, venue, the places open,
 * the fee only when the match has one set, and "first game free" only for
 * a club whose entry carries the offer (Sutton FC). Anything not provably
 * that game, still joinable, gives no card (the caller shows the generic
 * one): no code, an unknown code, a past, cancelled or full game.
 * Pure; no clock, no database, no model: $0.
 */
import { describe, expect, it } from "vitest";
import { campaignGameCard, type CampaignNextGame } from "../campaign-game-card";
import { campaignGameClub, type CampaignGameClub } from "../campaign-game-line";
import { gameShareCode, readGameShareCode } from "../game-share-code";

const SUTTON = campaignGameClub("fb1")!;
const OTHER_CLUB: CampaignGameClub = { orgId: "some-other-club", area: "Cheam", firstGameFree: false };

/** Tue 1 Dec 2026, 21:30 London (GMT). */
const TUE_1_DEC = new Date("2026-12-01T21:30:00Z");
const NOW = new Date("2026-11-29T10:00:00Z");
const ID = "cmtbrqkw10004009kjw3lrvst";
const G = gameShareCode(ID);

function game(over: Partial<CampaignNextGame> = {}): CampaignNextGame {
  return { id: ID, status: "UPCOMING", date: TUE_1_DEC, maxPlayers: 14, venue: "Goals North Cheam", placesOpen: 3, feePerPlayer: null, ...over };
}

const card = (o: { club?: CampaignGameClub | null; gameCode?: string | null; next?: CampaignNextGame | null; now?: Date; lang?: "en" | "tr" } = {}) =>
  campaignGameCard({
    club: o.club === undefined ? SUTTON : o.club,
    gameCode: o.gameCode === undefined ? G : o.gameCode,
    next: o.next === undefined ? game() : o.next,
    now: o.now ?? NOW,
    lang: o.lang ?? "en",
  });

describe("the game code", () => {
  it("is 8 lowercase hex characters, the same for the same match, never the id", () => {
    expect(G).toMatch(/^[0-9a-f]{8}$/);
    expect(gameShareCode(ID)).toBe(G);
    expect(gameShareCode("another-match")).not.toBe(G);
    expect(ID).not.toContain(G);
  });
  it("is read off the URL as g, trimmed and lowercased; anything else is no code", () => {
    expect(readGameShareCode({ g: ` ${G.toUpperCase()} ` })).toBe(G);
    for (const g of [undefined, "", "xyz", "12345678a", "1234567g", ["abcd1234"]]) expect(readGameShareCode({ g })).toBeNull();
  });
});

describe("Sutton FC's Tuesday game", () => {
  it("English: the game, the places, first game free, no price while no fee is set", () => {
    expect(card()).toEqual({
      title: "Tuesday 7-a-side in Sutton, first game free",
      description: "Tue 1 Dec, 9:30pm at Goals North Cheam. 3 places open. Sign up free and MatchTime can offer you a place on WhatsApp.",
      headline: "Tuesday 7-a-side in Sutton",
      lines: ["Tue 1 Dec, 9:30pm", "Goals North Cheam"],
      imageBadge: "First game free",
      imageAlt: "MatchTime: Tuesday 7-a-side in Sutton, first game free. Tue 1 Dec, 9:30pm at Goals North Cheam.",
    });
  });
  it("Turkish: the same game in Turkish", () => {
    expect(card({ lang: "tr" })).toEqual({
      title: "Sutton, Salı 7'ye 7 maçı: ilk maç ücretsiz",
      description: "1 Aralık Salı, 21:30, Goals North Cheam. 3 yer boş. Ücretsiz kaydol, MatchTime bu maçta sana WhatsApp'tan yer teklif edebilir.",
      headline: "Sutton, Salı 7'ye 7 maçı",
      lines: ["1 Aralık Salı, 21:30", "Goals North Cheam"],
      imageBadge: "İlk maç ücretsiz",
      imageAlt: "MatchTime: Sutton, Salı 7'ye 7 maçı: ilk maç ücretsiz. 1 Aralık Salı, 21:30, Goals North Cheam.",
    });
  });
});

describe("first game free only for the club that gives it", () => {
  it("another club: no offer anywhere on the card, the places in the badge", () => {
    const c = card({ club: OTHER_CLUB })!;
    expect(c.title).toBe("Tuesday 7-a-side in Cheam");
    expect(c.imageBadge).toBe("3 places open");
    expect(JSON.stringify(c)).not.toMatch(/free game|first game|ilk maç/i);
    const tr = card({ club: OTHER_CLUB, lang: "tr" })!;
    expect(tr.imageBadge).toBe("3 yer boş");
    expect(JSON.stringify(tr)).not.toMatch(/ilk maç/i);
  });
});

describe("the places", () => {
  it("one place reads singular", () => {
    expect(card({ next: game({ placesOpen: 1 }) })!.description).toContain(" 1 place open. ");
    expect(card({ next: game({ placesOpen: 1 }), club: OTHER_CLUB })!.imageBadge).toBe("1 place open");
    expect(card({ next: game({ placesOpen: 1 }), lang: "tr" })!.description).toContain(" 1 yer boş. ");
  });
  it("a full game: no card at all, never a place that is not there", () => {
    expect(card({ next: game({ placesOpen: 0 }) })).toBeNull();
  });
});

describe("the price only when the match fee is set", () => {
  it("a fee set: the price, in both languages", () => {
    expect(card({ next: game({ feePerPlayer: 6 }) })!.description).toBe(
      "Tue 1 Dec, 9:30pm at Goals North Cheam. 3 places open. £6 a game. Sign up free and MatchTime can offer you a place on WhatsApp.",
    );
    expect(card({ next: game({ feePerPlayer: 6.5 }) })!.description).toContain(" £6.50 a game. ");
    expect(card({ next: game({ feePerPlayer: 6 }), lang: "tr" })!.description).toContain(" Maç başı £6. ");
  });
  it("no fee, or a zero fee: no £ anywhere", () => {
    for (const feePerPlayer of [null, 0, undefined]) expect(JSON.stringify(card({ next: game({ feePerPlayer }) }))).not.toContain("£");
  });
});

describe("never a stale or wrong game: no card, the caller shows the generic one", () => {
  it("no g on the link", () => expect(card({ gameCode: null })).toBeNull());
  it("a g that is not this club's next game (unknown, or another week's)", () => {
    expect(card({ gameCode: "00000000" })).toBeNull();
    expect(card({ gameCode: gameShareCode("last-weeks-match") })).toBeNull();
  });
  it("no next game, or a code that sells no club's game", () => {
    expect(card({ next: null })).toBeNull();
    expect(card({ club: null })).toBeNull();
  });
  it("a past game, or one kicking off now", () => {
    expect(card({ now: new Date(TUE_1_DEC.getTime() + 60_000) })).toBeNull();
    expect(card({ now: TUE_1_DEC })).toBeNull();
  });
  it("a cancelled or completed game", () => {
    for (const status of ["CANCELLED", "COMPLETED"]) expect(card({ next: game({ status }) })).toBeNull();
  });
  it("teams made is still the live game", () => {
    for (const status of ["TEAMS_GENERATED", "TEAMS_PUBLISHED"]) expect(card({ next: game({ status }) })).not.toBeNull();
  });
  it("more than 8 days away, as the page's game line", () => {
    expect(card({ now: new Date(TUE_1_DEC.getTime() - 9 * 24 * 3600_000) })).toBeNull();
  });
  it("no venue to name", () => expect(card({ next: game({ venue: " " }) })).toBeNull());
});

describe("house rules and privacy", () => {
  const all = [card(), card({ lang: "tr" }), card({ club: OTHER_CLUB, next: game({ feePerPlayer: 5, placesOpen: 1 }) }), card({ club: OTHER_CLUB, lang: "tr" })];
  it("no em or en dash, never a waiting list, never 'bot' or 'bulk'", () => {
    const s = JSON.stringify(all);
    expect(s).not.toMatch(/[—–]/);
    expect(s).not.toMatch(/waiting list|bekleme listesi|\bbot\b|\bbulk\b/i);
  });
  it("short enough for a preview card", () => {
    for (const c of all) {
      expect(c!.title.length).toBeLessThanOrEqual(60);
      expect(c!.description.length).toBeLessThanOrEqual(200);
    }
  });
  it("no match id on the card", () => expect(JSON.stringify(all)).not.toContain(ID));
});
