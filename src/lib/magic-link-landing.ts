/**
 * Where the magic-link landing page (/r/<token>) goes, decided without the
 * browser so every exit can be tested (src/app/r/[token]/page.tsx does
 * what this says).
 *
 *   go       signed in: the rating page, a same-site next path, or home
 *   expired  a link of ours whose expiry has passed: sign in, carrying it
 *            (src/lib/expired-link.ts)
 *   error    anything else, a thrown sign-in included: "This link isn't valid"
 *   null     the page went away meanwhile: do nothing
 *
 * A short code (no ".") is resolved to its token first; a long token
 * carries its own destination in its payload, read here without
 * verifying (the sign-in verifies it).
 */
export type LandingOutcome = { kind: "go"; to: string } | { kind: "expired"; to: string } | { kind: "error" };

export interface LandingDeps {
  /** GET /api/r/<code or token>: 200 { token }, 410 expired, else 404. */
  resolve: (codeOrToken: string) => Promise<{ status: number; token?: string }>;
  /** The magic-link sign-in (next-auth `signIn` with redirect false). */
  signIn: (token: string) => Promise<{ ok?: boolean; error?: string } | undefined>;
  cancelled: () => boolean;
}

interface PayloadPreview {
  purpose?: string;
  matchId?: string;
  nextPath?: unknown;
}

function preview(token: string): PayloadPreview | null {
  try {
    const body = token.split(".")[0];
    if (!body) return null;
    const padded = body.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (body.length % 4)) % 4);
    return JSON.parse(atob(padded)) as PayloadPreview;
  } catch {
    return null;
  }
}

function destination(p: PayloadPreview | null): string {
  if (p?.purpose === "rate-match" && p.matchId) return `/matches/${p.matchId}/rate`;
  // Same-origin paths only: never an arbitrary URL from a token payload.
  if (typeof p?.nextPath === "string" && p.nextPath.startsWith("/") && !p.nextPath.startsWith("//")) return p.nextPath;
  return "/";
}

const expiredTo = (token: string) => `/login?expired=1&link=${encodeURIComponent(token)}`;

/** Is this an expired link of ours? False when the server cannot be asked. */
async function isExpired(deps: LandingDeps, codeOrToken: string): Promise<boolean> {
  try {
    return (await deps.resolve(codeOrToken)).status === 410;
  } catch {
    return false;
  }
}

export async function magicLinkLanding(token: string, deps: LandingDeps): Promise<LandingOutcome | null> {
  if (!token) return { kind: "error" };

  let realToken = token;
  if (!token.includes(".")) {
    try {
      const res = await deps.resolve(token);
      if (res.status === 200 && res.token) realToken = res.token;
      else if (res.status === 410) return deps.cancelled() ? null : { kind: "expired", to: expiredTo(token) };
    } catch {
      // Could not resolve: the error card below.
    }
    if (deps.cancelled()) return null;
    if (realToken === token) return { kind: "error" };
  }

  let result: { ok?: boolean; error?: string } | undefined;
  try {
    result = await deps.signIn(realToken);
  } catch {
    result = undefined;
  }
  if (deps.cancelled()) return null;

  if (!result || result.error || !result.ok) {
    // An expired link: sign in and carry on, not a dead end.
    const expired = await isExpired(deps, token);
    if (deps.cancelled()) return null;
    return expired ? { kind: "expired", to: expiredTo(token) } : { kind: "error" };
  }
  return { kind: "go", to: destination(preview(realToken)) };
}
