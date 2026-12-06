import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * THE /play CONFIRM STEP IN THE PLAYER GUIDE (2026-12-06). A parent signed
 * up his adult son and waited for MatchTime to message them. MatchTime only
 * answers a number that writes first (`pool/confirm.ts`), and the number
 * that sends the code is the one recorded. The guide's pool section says
 * so, and the code's days come from `POOL_CONFIRM.codeTtlDays`, never typed.
 */
const ROOT = path.resolve(__dirname, "../../..");
const PLAYER = readFileSync(path.join(ROOT, "src/app/help/player/page.tsx"), "utf8").replace(/&apos;/g, "'").replace(/\s+/g, " ");

describe("the player guide's pool section: you send first", () => {
  it("open WhatsApp and press send, from your own phone, we don't message first", () => {
    expect(PLAYER).toContain(
      "The page then gives you a WhatsApp message with a code. Open WhatsApp and press send, from the player's own phone: the number it comes from is the one we save. MatchTime doesn't message you first, so you're not in until you send it.",
    );
  });
  it("the code's days come from the constant", () => {
    expect(PLAYER).toContain("The code works for {POOL_CONFIRM.codeTtlDays} days.");
    expect(PLAYER).toMatch(/import \{ POOL_CONFIRM \} from "@\/lib\/pool\/rules";/);
  });
  it("MatchTime asks about times only once the code is sent", () => {
    expect(PLAYER).toContain("Once you've sent it, MatchTime asks you on WhatsApp which times suit you");
  });
});
