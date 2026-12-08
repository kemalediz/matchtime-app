/**
 * The Pi's participant-sweep log line (8 Dec 2026): it also says how many
 * guests the sweep made ordinary members, by user id. Never a phone.
 */
import { describe, expect, it } from "vitest";
import { formatSyncParticipantsLog } from "./sync-log";

describe("formatSyncParticipantsLog", () => {
  it("keeps the old counts and adds the adopted guests' user ids", () => {
    expect(
      formatSyncParticipantsLog("Sutton FC", { added: 1, alreadyKnown: 20, skippedNoPhone: 2, restoredMembership: 1, adopted: 2, adoptedUserIds: ["u1", "u2"], total: 23 }),
    ).toBe("[sync-participants] Sutton FC: 1 added, 20 known, 2 no-phone, 1 restored, 2 adopted (u1, u2), total=23");
  });
  it("an older web app with no adopted field reads as 0", () => {
    expect(formatSyncParticipantsLog("Vets", { added: 0, alreadyKnown: 5, total: 5 })).toBe(
      "[sync-participants] Vets: 0 added, 5 known, 0 no-phone, 0 restored, 0 adopted, total=5",
    );
  });
});
