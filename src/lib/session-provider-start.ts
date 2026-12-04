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
 * e2e/web/auth-switch-user.spec.ts). The /r page uses no session itself.
 */
export function sessionProviderStart(pathname: string | null): null | undefined {
  return pathname?.startsWith("/r/") ? null : undefined;
}
