import { describe, expect, it } from "vitest";
import { sessionProviderStart } from "../session-provider-start";

/**
 * The magic-link landing (/r/<token>) starts the client session as "none"
 * so the SessionProvider asks the server nothing while the link signs in.
 * Its session requests carried the OLD user's cookie, and the session
 * endpoint re-issues the cookie it was sent, so an answer landing after
 * the sign-in put the old user back (traced on the production server,
 * 4 Dec 2026, e2e/web/auth-switch-user.spec.ts).
 */
describe("sessionProviderStart", () => {
  it("starts the magic-link landing with no session, so nothing is fetched", () => {
    expect(sessionProviderStart("/r/eyJabc.def")).toBeNull();
    expect(sessionProviderStart("/r/Ab12Cd")).toBeNull();
  });

  it("leaves every other page to fetch the session as before", () => {
    for (const p of ["/", "/admin", "/admin/settings", "/login", "/r", "/rate", "/api/r/x", "/matches/m1/rate", null]) {
      expect(sessionProviderStart(p)).toBeUndefined();
    }
  });
});
