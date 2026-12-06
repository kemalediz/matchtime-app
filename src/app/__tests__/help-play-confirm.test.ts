import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * THE /play CONFIRM STEP IN THE PLAYER GUIDE (2026-12-06). A parent signed
 * up his adult son and waited for MatchTime to message them. MatchTime
 * cannot write to a sign-up until its code arrives (`pool/confirm.ts`). The
 * guide's pool section says so, scoped to the sign-ups that get a code
 * (/play, and a profile with no number; a member with a number joins at
 * once, `play-elsewhere-card.tsx`), and the code's days come from
 * `POOL_CONFIRM.codeTtlDays`, never typed. After joining MatchTime does
 * write first (game offers), so no blanket "doesn't message you first".
 */
const ROOT = path.resolve(__dirname, "../../..");
const PLAYER = readFileSync(path.join(ROOT, "src/app/help/player/page.tsx"), "utf8").replace(/&apos;/g, "'").replace(/\s+/g, " ");

describe("the player guide's pool section: the code step", () => {
  it("scoped to /play and a profile with no number; open WhatsApp and press send; can't message you until then", () => {
    expect(PLAYER).toContain(
      "If you sign up at matchtime.ai/play, or your profile has no phone number yet, the page then gives you a WhatsApp message with a code. Open WhatsApp and press send, from the phone of the person who'll play: it confirms that number. MatchTime can't message you until you've sent it, so you're not in before then.",
    );
  });
  it("a member with a number joins at once, no code", () => {
    expect(PLAYER).toContain("From a profile that already has your phone number, you're in straight away, with no code.");
  });
  it("the code's days come from the constant, as up to", () => {
    expect(PLAYER).toContain("The code works for up to {POOL_CONFIRM.codeTtlDays} days.");
    expect(PLAYER).toMatch(/import \{ POOL_CONFIRM \} from "@\/lib\/pool\/rules";/);
  });
  it("no blanket claim that MatchTime never writes first, and no claim about which number is saved", () => {
    expect(PLAYER).not.toMatch(/doesn't message you first|the one we save/);
  });
  it("MatchTime asks about times once you're in", () => {
    expect(PLAYER).toContain("Once you're in, MatchTime asks you on WhatsApp which times suit you");
  });
});
