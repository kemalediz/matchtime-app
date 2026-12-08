import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Both web guides explain how a guest who played joins the club's group
 * (Kemal, 8 Dec 2026), only while GUEST_GROUP_INVITE_ENABLED is on, with
 * no dashes: the guest's own yes, then the organisers' (the tagged YES or
 * the card), the link or his number, and nothing said to him on a no.
 */
const read = (p: string) => readFileSync(path.resolve(__dirname, p), "utf8");
const blockOf = (src: string) => src.slice(src.indexOf("{isGuestGroupInviteEnabled() && ("), src.indexOf(")}", src.indexOf("{isGuestGroupInviteEnabled() && (")));

describe("organiser guide: a guest who played wants to join the group", () => {
  const block = blockOf(read("../help/admin/page.tsx"));
  it("is behind the flag, and says how organisers answer", () => {
    expect(block).toContain('id="guest-joins-group"');
    expect(block).toContain("<code>@Match Time YES</code>");
    expect(block).toContain("Send the invite link");
    // Asked by DM, an organiser can just reply yes or no (Kemal, 8 Dec 2026).
    expect(block).toMatch(/reply yes or no/);
    expect(block).toMatch(/both say yes/);
    expect(block).toMatch(/his number/);
    expect(block).toMatch(/isn&apos;t told anything/);
    // His "not now" is asked again after his next game (Kemal, 8 Dec 2026).
    expect(block).toMatch(/not now, it asks again after his next game with you,\s+three times at most/);
  });
  it("has no em or en dashes, and no waiting list", () => {
    expect(block).not.toMatch(/[–—]/);
    expect(block).not.toMatch(/waiting list/i);
  });
});

describe("player guide: played as a guest", () => {
  const block = blockOf(read("../help/player/page.tsx"));
  it("is behind the flag, and says he is asked once and the club must agree", () => {
    expect(block).toContain('id="guest-joins-group"');
    expect(block).toMatch(/once/);
    expect(block).toMatch(/the club agrees/);
    // He can answer in words (Kemal, 8 Dec 2026: "typed yes should be allowed").
    expect(block).toMatch(/reply yes, no or not now/);
    // Not now: asked again after his next game; no: never again (Kemal, 8 Dec 2026).
    expect(block).toMatch(/Not now means\s+it asks again after your next game there, three times at most/);
    expect(block).toMatch(/won&apos;t ask again for that club/);
    expect(block).not.toMatch(/[–—]/);
  });
});
