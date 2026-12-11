import { describe, expect, it, vi } from "vitest";
import { magicLinkLanding, type LandingDeps } from "../magic-link-landing";

/** A token shaped like ours: base64url JSON payload, ".", signature. */
function tokenFor(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.sig`;
}

function deps(over: Partial<LandingDeps> = {}): LandingDeps {
  return {
    resolve: vi.fn(async () => ({ status: 404 })),
    signIn: vi.fn(async () => ({ ok: true })),
    cancelled: () => false,
    ...over,
  };
}

describe("magicLinkLanding: where the /r page goes", () => {
  it("no token: the error card", async () => {
    expect(await magicLinkLanding("", deps())).toEqual({ kind: "error" });
  });

  it("an expired short link goes to sign in, carrying the link, and never signs in", async () => {
    const d = deps({ resolve: vi.fn(async () => ({ status: 410 })) });
    expect(await magicLinkLanding("Ab12Cd", d)).toEqual({ kind: "expired", to: "/login?expired=1&link=Ab12Cd" });
    expect(d.signIn).not.toHaveBeenCalled();
  });

  it("a short code that will not resolve: the error card, and no sign-in", async () => {
    const d = deps({ resolve: vi.fn(async () => ({ status: 404 })) });
    expect(await magicLinkLanding("Ab12Cd", d)).toEqual({ kind: "error" });
    expect(d.signIn).not.toHaveBeenCalled();
  });

  it("a short code whose lookup throws: the error card", async () => {
    const d = deps({ resolve: vi.fn(async () => { throw new Error("offline"); }) });
    expect(await magicLinkLanding("Ab12Cd", d)).toEqual({ kind: "error" });
    expect(d.signIn).not.toHaveBeenCalled();
  });

  it("a short code that resolves signs in with its token", async () => {
    const real = tokenFor({ userId: "u1", purpose: "sign-in", nextPath: "/admin" });
    const d = deps({ resolve: vi.fn(async () => ({ status: 200, token: real })) });
    expect(await magicLinkLanding("Ab12Cd", d)).toEqual({ kind: "go", to: "/admin" });
    expect(d.signIn).toHaveBeenCalledWith(real);
  });

  it("a short code signs in and lands on its page WITH the query string (T589: Players filtered to one player)", async () => {
    const real = tokenFor({ userId: "u1", purpose: "sign-in", nextPath: "/admin/players?player=u-new", orgId: "o1" });
    const d = deps({ resolve: vi.fn(async () => ({ status: 200, token: real })) });
    expect(await magicLinkLanding("Ab12Cd", d)).toEqual({ kind: "go", to: "/admin/players?player=u-new" });
  });

  it("signIn throwing is the error card, not an unhandled failure", async () => {
    const d = deps({ signIn: vi.fn(async () => { throw new Error("network"); }) });
    expect(await magicLinkLanding(tokenFor({ purpose: "sign-in" }), d)).toEqual({ kind: "error" });
  });

  it("a refused sign-in of an expired long link goes to sign in with it", async () => {
    const t = tokenFor({ purpose: "sign-in", nextPath: "/admin" });
    const d = deps({ signIn: vi.fn(async () => ({ ok: false, error: "CredentialsSignin" })), resolve: vi.fn(async () => ({ status: 410 })) });
    expect(await magicLinkLanding(t, d)).toEqual({ kind: "expired", to: `/login?expired=1&link=${encodeURIComponent(t)}` });
    expect(d.resolve).toHaveBeenCalledWith(t);
  });

  it("a refused sign-in that is not an expired link: the error card", async () => {
    const d = deps({ signIn: vi.fn(async () => ({ ok: false, error: "CredentialsSignin" })), resolve: vi.fn(async () => ({ status: 404 })) });
    expect(await magicLinkLanding(tokenFor({ purpose: "sign-in" }), d)).toEqual({ kind: "error" });
  });

  it("after signing in: the rating page, a same-site next path, or home", async () => {
    expect(await magicLinkLanding(tokenFor({ purpose: "rate-match", matchId: "m1" }), deps())).toEqual({ kind: "go", to: "/matches/m1/rate" });
    expect(await magicLinkLanding(tokenFor({ purpose: "sign-in", nextPath: "/admin/settings#x" }), deps())).toEqual({ kind: "go", to: "/admin/settings#x" });
    expect(await magicLinkLanding(tokenFor({ purpose: "sign-in", nextPath: "//evil.example" }), deps())).toEqual({ kind: "go", to: "/" });
    expect(await magicLinkLanding(tokenFor({ purpose: "sign-in" }), deps())).toEqual({ kind: "go", to: "/" });
  });

  it("a page that has gone away gets nothing to do", async () => {
    let gone = false;
    const d = deps({ signIn: vi.fn(async () => { gone = true; return { ok: true }; }), cancelled: () => gone });
    expect(await magicLinkLanding(tokenFor({ purpose: "sign-in" }), d)).toBeNull();
  });
});
