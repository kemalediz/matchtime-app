/**
 * WHERE THE GROUP INVITE REPLY SITS IN THE DM ORDER (Kemal, 8 Dec 2026:
 * "typed yes should be allowed"). Pinned by reading the pipeline's source,
 * as the other DM order guards do: after the rails (the sender is known
 * and served) and before every step that reads a yes or no without
 * knowing which message it answers, so a "yes" to the invite question is
 * never an IN, a guest for tonight or a Q&A, and never runs for a coded
 * partner ask's DM.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(path.resolve(__dirname, "..", "inbound-dm.ts"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");
const at = (needle: string) => {
  const i = src.indexOf(needle);
  expect(i, needle).toBeGreaterThan(-1);
  return i;
};

describe("the group invite reply in the DM order", () => {
  const mine = () => at("answerGuestInviteReply({");

  it("runs once the sender is known and served (after the silence and setting-up rails)", () => {
    expect(mine()).toBeGreaterThan(at('ignored: "unknown-sender"'));
    expect(mine()).toBeGreaterThan(at('ignored: "club-not-approved"'));
    expect(mine()).toBeGreaterThan(at("handleSettingUpDm({"));
  });

  it("runs before every step that reads a yes or no without knowing which message it answers", () => {
    for (const later of [
      "handleGuestCardDms({",
      "handleCodedPartnerAskDm({",
      "subscriptionCommandOf(",
      "handleCalloffDmReply({",
      "handlePaymentClaimDm({",
      "db.tentativeAvailability.findMany(",
      "handlePairingReplyDm({",
      "answerPoolOfferReply({",
      "handleDmHelp({",
    ]) {
      expect(mine(), later).toBeLessThan(at(later));
    }
  });

  it("is skipped for a coded partner ask's DM", () => {
    const guard = src.lastIndexOf("if (!codedAsk) {", mine());
    expect(guard).toBeGreaterThan(-1);
    expect(src.slice(guard, mine())).not.toMatch(/\n  }\n/);
  });
});
