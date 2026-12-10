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
    // Since 10 Dec the guard also skips the step when the bench step proved
    // there is no invite to answer (`inviteCheck === false`).
    const guard = src.lastIndexOf("if (!codedAsk && inviteCheck !== false) {", mine());
    expect(guard).toBeGreaterThan(-1);
    expect(src.slice(guard, mine())).not.toMatch(/\n  }\n/);
  });

  it("a load failure of the step costs the step, never the DM", () => {
    const i = mine();
    const block = src.slice(src.lastIndexOf('await import("@/lib/pool/guest-invite-reply")', i), i + 400);
    expect(block).toMatch(/\.catch\(/);
  });
});

describe("the bench offer stands aside for the invite question (review of 4a579542, 2)", () => {
  const guard = () => at("dmAnswersInviteQuestion({");
  it("is checked once a bench claimant is found, before the offer is read", () => {
    expect(guard()).toBeGreaterThan(at("let claimant:"));
    expect(guard()).toBeLessThan(at("const matchOrg = await db.match.findUnique({"));
  });
  it("a yes for the invite drops the claimant, and a failed check never blocks the offer", () => {
    const block = src.slice(guard(), guard() + 400);
    expect(block).toMatch(/\.catch\(\(\) => false\)/);
    expect(block).toMatch(/if \(forInvite\) claimant = null;/);
  });
});

describe("one invite check per DM for a bench claimant (review of 40faf6e8, 3)", () => {
  it("the bench step tells the check an open bench offer is his, and step 1b is skipped when that check already said no", () => {
    const guardAt = at("dmAnswersInviteQuestion({");
    expect(src.slice(guardAt, guardAt + 300)).toMatch(/benchOfferOpen: true/);
    const stepAt = at("answerGuestInviteReply({");
    const before = src.slice(src.lastIndexOf("if (!codedAsk", stepAt), stepAt);
    expect(before).toMatch(/inviteCheck !== false/);
  });
});
