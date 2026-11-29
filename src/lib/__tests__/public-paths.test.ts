import { describe, it, expect } from "vitest";
import { isPublicPath, retiredAuthRedirect } from "../public-paths";

/**
 * 2026-10-11: WhatsApp is the only way in. The email sign-up pages are
 * gone from the product; an old link to one goes somewhere useful
 * instead of a 404, whether or not the visitor is signed in.
 */
describe("retiredAuthRedirect", () => {
  it("sends the email sign-up page to /signup", () => {
    expect(retiredAuthRedirect("/signup-email")).toBe("/signup");
  });

  it("sends the email verification page to /login", () => {
    expect(retiredAuthRedirect("/verify-email")).toBe("/login");
  });

  // The local player pool's sign-up (slice L2): public, and its API; the
  // manage page needs the person's session.
  it("lets a visitor sign up to the player pool, but not manage a profile signed out", () => {
    expect(isPublicPath("/play")).toBe(true);
    expect(isPublicPath("/api/play/signup")).toBe(true);
    expect(isPublicPath("/play/manage")).toBe(false);
    expect(isPublicPath("/playground")).toBe(false);
    expect(isPublicPath("/api/player")).toBe(false);
  });

  // A friend link (2026-10-31): the friend has no session; the signed token is the access control.
  it("lets a friend open his friend link, and nothing that merely starts like it", () => {
    expect(isPublicPath("/play/f/abc.def")).toBe(true);
    expect(isPublicPath("/play/f")).toBe(false);
    expect(isPublicPath("/play/fixtures")).toBe(false);
  });

  // A shared /play link's picture (2026-11-03): Facebook, Nextdoor, WhatsApp
  // and X fetch it with no session. It 307-redirected to /login, so the
  // preview had no picture.
  it("lets a link preview fetcher load /play's picture, and nothing that merely starts like it", () => {
    expect(isPublicPath("/play/opengraph-image")).toBe(true);
    expect(isPublicPath("/play/twitter-image")).toBe(true);
    expect(isPublicPath("/play/opengraph-imagex")).toBe(false);
    expect(isPublicPath("/play/manage/opengraph-image")).toBe(false);
  });

  // One game's picture under a post's link (2026-11-29).
  it("lets a link preview fetcher load one game's picture, and nothing that merely starts like it", () => {
    expect(isPublicPath("/play/game-image")).toBe(true);
    expect(isPublicPath("/play/game-imagex")).toBe(false);
    expect(isPublicPath("/play/game-image/x")).toBe(false);
  });

  // The partner pool invite (2026-11-02): his own signed link, from his own WhatsApp; no session.
  it("lets a partner player open his pool invite link, and nothing that merely starts like it", () => {
    expect(isPublicPath("/play/j/abc.def.ghi")).toBe(true);
    expect(isPublicPath("/play/j")).toBe(false);
    expect(isPublicPath("/play/join")).toBe(false);
  });

  // The players' page (website update, 2026-10-25): read before signing up.
  it("lets a visitor read the players' page, and nothing under it", () => {
    expect(isPublicPath("/players")).toBe(true);
    expect(isPublicPath("/players/x")).toBe(false);
    expect(isPublicPath("/api/players")).toBe(false);
  });

  it("lets a visitor read the pricing page", () => {
    expect(isPublicPath("/pricing")).toBe(true);
    expect(isPublicPath("/pricing/x")).toBe(false);
  });

  it.each(["/", "/login", "/signup", "/admin", "/signup-emails", "/verify-email/x"])("leaves %s alone", (p) => {
    expect(retiredAuthRedirect(p)).toBeNull();
  });
});

/**
 * The marketing site links to the help guides, and the ad Kemal posts in
 * other football groups points people at them. A signed-out visitor must
 * be able to read them without being bounced to /login.
 */
describe("isPublicPath", () => {
  it.each(["/help", "/help/player", "/help/admin"])(
    "lets signed-out visitors read %s",
    (p) => {
      expect(isPublicPath(p)).toBe(true);
    },
  );

  // The privacy policy (local player pool slice L0) must be readable by
  // anyone before they sign up or share any detail.
  it("lets signed-out visitors read the privacy policy", () => {
    expect(isPublicPath("/privacy")).toBe(true);
    expect(isPublicPath("/privacyx")).toBe(false);
  });

  // The local player pool's sign-up (slice L2): public, and its API; the
  // manage page needs the person's session.
  it("lets a visitor sign up to the player pool, but not manage a profile signed out", () => {
    expect(isPublicPath("/play")).toBe(true);
    expect(isPublicPath("/api/play/signup")).toBe(true);
    expect(isPublicPath("/play/manage")).toBe(false);
    expect(isPublicPath("/playground")).toBe(false);
    expect(isPublicPath("/api/player")).toBe(false);
  });

  it.each(["/", "/login", "/signup", "/sitemap.xml", "/robots.txt", "/join/abc", "/r/tok", "/api/stripe/webhook"])(
    "keeps the existing public route %s public",
    (p) => {
      expect(isPublicPath(p)).toBe(true);
    },
  );

  // The badge share card is an image shared straight into WhatsApp, public
  // by cuid like the Wrapped card. The route itself 404s unless the badge
  // is earned (src/lib/badge-card.ts).
  it.each(["/api/wrapped/u1", "/api/badge-card/u1/mom-machine"])(
    "serves the public share card %s without a session",
    (p) => {
      expect(isPublicPath(p)).toBe(true);
    },
  );

  // A club's list poster or team sheet (2026-10-14): fetched by the Pi with
  // no session. The signed, short-lived token in the path is the access
  // control (src/lib/graphic-token.ts); the route 404s without one.
  it("serves a graphic by its signed token without a session", () => {
    expect(isPublicPath("/api/graphics/abc.def")).toBe(true);
    expect(isPublicPath("/api/graphicsx")).toBe(false);
  });

  it.each(["/admin", "/admin/players", "/profile", "/matches/123", "/helpdesk", "/help-me", "/create-org"])(
    "still gates the signed-in route %s",
    (p) => {
      expect(isPublicPath(p)).toBe(false);
    },
  );
});
