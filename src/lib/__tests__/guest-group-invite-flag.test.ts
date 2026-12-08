/**
 * GUEST_GROUP_INVITE_ENABLED, and its test header (honoured only under
 * MT_TEST_MODE=1, so production never reads it).
 */
import { describe, expect, it } from "vitest";
import { GUEST_GROUP_INVITE_TEST_HEADER, guestGroupInviteEnvForRequest, isGuestGroupInviteEnabled } from "../guest-group-invite-flag";

const req = (v?: string) => new Request("http://x/api/whatsapp/dm-reply", { headers: v === undefined ? {} : { [GUEST_GROUP_INVITE_TEST_HEADER]: v } });

describe("the guest group invite flag for a DM request", () => {
  it("production ignores the header", () => {
    const env = { GUEST_GROUP_INVITE_ENABLED: "0" };
    expect(isGuestGroupInviteEnabled(guestGroupInviteEnvForRequest(req("1"), env))).toBe(false);
  });
  it("under MT_TEST_MODE=1 the header switches it either way", () => {
    expect(isGuestGroupInviteEnabled(guestGroupInviteEnvForRequest(req("1"), { MT_TEST_MODE: "1", GUEST_GROUP_INVITE_ENABLED: "0" }))).toBe(true);
    expect(isGuestGroupInviteEnabled(guestGroupInviteEnvForRequest(req("0"), { MT_TEST_MODE: "1", GUEST_GROUP_INVITE_ENABLED: "1" }))).toBe(false);
  });
  it("no header: the env as it is", () => {
    const env = { MT_TEST_MODE: "1", GUEST_GROUP_INVITE_ENABLED: "1" };
    expect(guestGroupInviteEnvForRequest(req(), env)).toBe(env);
  });
});
