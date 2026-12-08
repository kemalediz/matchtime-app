/**
 * GUEST_GROUP_INVITE_ENABLED: inviting a guest who played into the club's
 * WhatsApp group (Kemal, 8 Dec 2026). OFF unless explicitly on (1, true, on
 * or yes), like every new flow (`self-join-flag.ts`, `dm-reply-priority.ts`).
 *
 * Switch it on only after the migration
 * `prisma/migrations/20261208120000_guest_group_invite/migration.sql` is
 * applied: it widens the "ClubInvitation_origin_check" CHECK to the new
 * origin `guest-after-game`, and an insert of that origin fails without it.
 *
 * Read per call. A caller may pass an env (the pool's resolved env, which
 * carries the process env's keys); a key it does not carry is read from
 * the process env, so a caller that passes `{}` still reads the real flag.
 */
export const GUEST_GROUP_INVITE_ENV = "GUEST_GROUP_INVITE_ENABLED";

type Env = Record<string, string | undefined>;

export function isGuestGroupInviteEnabled(env: Env = process.env): boolean {
  const v = env[GUEST_GROUP_INVITE_ENV] ?? process.env[GUEST_GROUP_INVITE_ENV];
  return /^(1|true|on|yes)$/i.test((v ?? "").trim());
}

/** TEST-ONLY: per request, the e2e harness switches the flow with this
 *  header ("1" or "0"), honoured only under MT_TEST_MODE=1 (as the pool's
 *  `x-mt-test-pool-open`). Production never reads it. */
export const GUEST_GROUP_INVITE_TEST_HEADER = "x-mt-test-guest-invite";

/** The env a DM request runs the flow on: the process env, with the test
 *  header's value under MT_TEST_MODE=1. */
export function guestGroupInviteEnvForRequest(request: Request, env: Env = process.env): Env {
  if (env.MT_TEST_MODE !== "1") return env;
  const v = request.headers.get(GUEST_GROUP_INVITE_TEST_HEADER);
  return v === "1" || v === "0" ? { ...env, [GUEST_GROUP_INVITE_ENV]: v } : env;
}
