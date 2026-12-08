import { afterEach, describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildHelpReply } from "@/lib/onboarding-conversation";
import { POOL_NEAR_MISS_ENV } from "@/lib/pool/near-miss";

/**
 * Games a little beyond a player's own limit (Kemal, 8 Dec 2026): both web
 * guides and "help pool" say so, only while POOL_NEAR_MISS_ENABLED is on,
 * with no dashes, naming the 15 mile limit and that it is a question.
 */
const read = (p: string) => readFileSync(path.resolve(__dirname, p), "utf8");
const OPEN = "{isPoolNearMissEnabled() && (";
const blockOf = (src: string) => src.slice(src.indexOf(OPEN), src.indexOf(")}", src.indexOf(OPEN)));

describe("both guides: a game a little further", () => {
  for (const [who, file] of [
    ["organiser", "../help/admin/page.tsx"],
    ["player", "../help/player/page.tsx"],
  ] as const) {
    it(`${who}: behind the flag, the hard limit, a question, no dashes`, () => {
      const src = read(file);
      expect(src).toContain(OPEN);
      const block = blockOf(src);
      expect(block).toContain('data-testid="guide-pool-further"');
      expect(block).toContain("{POOL_NEAR_MISS_MAX_MILES}");
      expect(block).toMatch(/a little further/);
      expect(block).toMatch(/question/);
      expect(block).not.toMatch(/[–—]/);
      expect(block).not.toMatch(/waiting list/i);
    });
  }
});

describe("help pool: the extra line only while switched on", () => {
  const saved = process.env[POOL_NEAR_MISS_ENV];
  afterEach(() => {
    if (saved === undefined) delete process.env[POOL_NEAR_MISS_ENV];
    else process.env[POOL_NEAR_MISS_ENV] = saved;
  });
  const features = { pool: { platformOpen: true, clubFlag: true, open: true } } as never;
  const reply = (audience: "player" | "admin", lang: "en" | "tr") => buildHelpReply("pool", features, lang, { audience } as never);

  it("off: no such line", () => {
    delete process.env[POOL_NEAR_MISS_ENV];
    expect(reply("player", "en")).not.toMatch(/a little further/);
    expect(reply("admin", "en")).not.toMatch(/a little further/);
  });

  it("on: the player's and the organiser's line, in both languages", () => {
    process.env[POOL_NEAR_MISS_ENV] = "1";
    expect(reply("player", "en")).toMatch(/a game a little further than your travel distance \(up to 15 miles away\) is offered as a question/);
    expect(reply("admin", "en")).toMatch(/also asks players a little further away \(up to 15 miles\), as a question/);
    expect(reply("player", "tr")).toMatch(/biraz daha uzaktaki bir maç \(en fazla 15 mil\)/);
    expect(reply("admin", "tr")).toMatch(/biraz daha uzaktaki oyunculara da \(en fazla 15 mil\)/);
  });
});
