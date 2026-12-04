/**
 * A server action's refusal is RETURNED, not thrown (2026-12-04).
 *
 * Next.js replaces the message of an error thrown by a server action with
 * a generic "An error occurred in the Server Components render" in a
 * production build (only the digest reaches the browser). A page that
 * toasted `err.message` therefore showed players that generic line instead
 * of the reason ("The organiser hasn't finished connecting their bank
 * yet", caught by e2e/web/pay.spec.ts against `next start`).
 *
 * The rule:
 *   - A refusal meant for the person (a guard they can meet: a closed
 *     window, a switched-off method, not in the squad) comes back as
 *     `{ ok: false, error }` and the page shows `error`.
 *   - Anything unexpected (not signed in, a database or Stripe failure)
 *     is still thrown. The page shows its own fallback for those, never
 *     `err.message`.
 *
 * Shared lib code that cannot return a refusal (it is called by the bot
 * pipeline too) throws a `UserFacingError`; the action wraps the call in
 * `refusalsReturned` to turn it into a refusal.
 *
 * Pure, no server imports: the client half (`callAction`) is used by
 * "use client" components.
 */

export type Refusal = { ok: false; error: string };

export function refusal(error: string): Refusal {
  return { ok: false, error };
}

export function isRefusal(value: unknown): value is Refusal {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { ok?: unknown }).ok === false &&
    typeof (value as { error?: unknown }).error === "string"
  );
}

/** A refusal meant for the person, thrown by shared lib code. Still an
 *  `Error`, so a caller that reads `.message` (the bot pipeline) is
 *  unchanged. */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

/** Run `fn`; a `UserFacingError` becomes a returned refusal, anything
 *  else is thrown again. */
export async function refusalsReturned<T>(fn: () => Promise<T>): Promise<T | Refusal> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof UserFacingError) return refusal(err.message);
    throw err;
  }
}

/** The client half: call a server action and say what the page shows.
 *  A refusal shows its own sentence; a thrown error shows `fallback`
 *  (its message is Next's generic line in production). */
export async function callAction<T>(
  run: () => Promise<T | Refusal>,
  fallback: string,
): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
  let result: T | Refusal;
  try {
    result = await run();
  } catch (err) {
    // Keep the error (and Next's digest) in the console for support.
    console.error(err);
    return { ok: false, message: fallback };
  }
  if (isRefusal(result)) return { ok: false, message: result.error };
  return { ok: true, value: result as T };
}
