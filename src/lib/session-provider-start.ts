/**
 * What the client SessionProvider starts from on a page.
 *
 * `undefined` (every page but one): it asks `/api/auth/session` on mount,
 * as it always has.
 *
 * `null` on the magic-link landing (/r/<token>): it starts as "no session"
 * and asks the server nothing until the link has signed in (next-auth's
 * provider skips its mount request, its echo of that request and its
 * tab-focus request while its session is null; `signIn` then loads the new
 * session itself). Why: in a browser already signed in as someone else,
 * those requests carried the OLD user's cookie, and the session endpoint
 * re-issues the cookie it is sent. One answering after the sign-in's own
 * answer put the old user's cookie back, so the link's page opened as the
 * old user (traced on the production server, 4 Dec 2026, 3 runs of 5 of
 * e2e/web/auth-switch-user.spec.ts).
 *
 * "Asks nothing" holds for a production build. Under `next dev`, React
 * Strict Mode mounts the provider twice; its cleanup forgets the starting
 * session, so the second mount fetches once as before.
 *
 * Every exit of the /r page that does not sign in must therefore restore
 * the real session itself: an expired link leaves with a full page load,
 * and the error card asks the provider to load the session (see
 * src/app/r/[token]/page.tsx and src/lib/magic-link-landing.ts).
 */
export function sessionProviderStart(pathname: string | null): null | undefined {
  return pathname?.startsWith("/r/") ? null : undefined;
}
