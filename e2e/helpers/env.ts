/**
 * Single source of truth for every e2e constant. NOTHING in here may
 * point at production — `assertSafeTestDbUrl` is the hard gate that
 * every DB-touching entry point (run.ts, playwright.config.ts,
 * test-db.ts) calls before connecting.
 */
import path from "node:path";
import { existsSync } from "node:fs";
import { APP_PORT_ENV, DB_PORT_ENV, resolvePorts } from "./ports";
import { requireDevApiKey } from "./dev-api-key";

// All entry points (npm scripts, the Playwright runner and its workers)
// run with cwd = repo root. Verified rather than assumed — this file is
// loaded in both CJS (playwright.config) and ESM (e2e/ is "type":
// "module") contexts, so __dirname/import.meta can't be used portably.
export const REPO_ROOT = process.cwd();
if (!existsSync(path.join(REPO_ROOT, "prisma", "schema.prisma"))) {
  throw new Error(`e2e: expected to run from the repo root, got cwd=${REPO_ROOT}`);
}

/**
 * Which ports this checkout owns. Derived from the checkout path, not
 * fixed, so two worktrees running the suite at once cannot share a
 * database or a dev server — see helpers/ports.ts for why derived rather
 * than dynamically allocated, and helpers/preflight.ts for what happens
 * when two checkouts hash to the same slot anyway.
 *
 * Everything else under `.e2e/` was already per-checkout (it hangs off
 * REPO_ROOT); the ports were the one piece of global state left.
 */
export const E2E_PORTS = resolvePorts(REPO_ROOT);

export const E2E = {
  /** Embedded Postgres — local-only, throwaway cluster under .e2e/. */
  DB_PORT: E2E_PORTS.db,
  DB_NAME: "matchtime_test",
  DB_USER: "postgres",
  DB_PASSWORD: "postgres",
  DATA_DIR: path.join(REPO_ROOT, ".e2e", "pgdata"),

  /** Next dev server under test. */
  APP_PORT: E2E_PORTS.app,

  /** One run per checkout — see acquireRunLock in helpers/preflight.ts.
   *  Overridable so the harness's own tests can exercise the guard
   *  without fighting a real run for the checkout's lock. */
  RUN_LOCK: process.env.MT_E2E_RUN_LOCK ?? path.join(REPO_ROOT, ".e2e", "run.lock"),

  /** Test-only secrets — deliberately NOT the prod values, so a token
   *  minted by the tests can never be valid against prod (and vice
   *  versa), and a prod-config'd server would 401 every API spec. */
  AUTH_SECRET: "mt-e2e-only-auth-secret-never-prod",
  WHATSAPP_API_KEY: "mt-e2e-whatsapp-key",
  CRON_SECRET: "mt-e2e-cron-secret",
  /** The Cloud webhook's two locks (PR C5): Meta's app secret, which
   *  signs every POST, and the verify token of the GET handshake. The
   *  flag CLOUD_API_ENABLED stays unset, so a signed POST does nothing. */
  WA_CLOUD_APP_SECRET: "mt-e2e-cloud-app-secret",
  WA_CLOUD_VERIFY_TOKEN: "mt-e2e-cloud-verify-token",

  /**
   * `MT_TEST_DM_QA_STUB`'s value — a FLAG, not a path.
   *
   * It was `MT_TEST_LLM_STUB_FILE`, and that name was doing two
   * unrelated jobs: it pointed at the file `analyzeBatch` read verdicts
   * out of, AND it is `src/lib/dm-qa.ts`'s stub flag, read there as a
   * plain truthiness test and never opened. §10 step 8 deleted
   * `analyzeBatch`; this PR deleted the file-writing helper with the
   * specs that used it, which left a variable called "LLM stub file"
   * that was neither an LLM stub nor a file.
   *
   * So it is renamed and its value is now just "1". With it set,
   * `answerScopedQuestion` returns the SCOPED CONTEXT itself instead of
   * calling Anthropic, which is how `e2e/sim/qa.spec.ts` asserts the
   * no-leak guarantee structurally (no raw phone digits ever enter a
   * model's context) rather than by reading a model's prose.
   */
  DM_QA_STUB: "1",

  /** The ROUTER stub file (§10 step 5). Carries the router's answer AND
   *  the two step-5 flags, because the dev server's environment is fixed
   *  at boot and a spec needs to run one request with the gate on and
   *  the next with it off. `{}` — the default `clearRouterStub()` writes
   *  — means "no override", so the flags fall back to the env, which is
   *  off. Every other spec is therefore untouched by its existence. */
  ROUTER_STUB_FILE: path.join(REPO_ROOT, ".e2e", "router-stub.json"),

  /** The EXTRACTOR stub file (§10 step 6). Body → the raw JSON the
   *  attendance extractor would have returned. §10 step 6 puts the
   *  extractor on the WRITE path, and a write path that can only be
   *  exercised by spending money is a write path nobody exercises — so
   *  the free suite has to be able to drive the whole engine. Absent or
   *  `{}` → every body extracts NO claims, which is the direction that
   *  cannot invent a write in a spec that has never heard of it. */
  EXTRACTOR_STUB_FILE: path.join(REPO_ROOT, ".e2e", "extractor-stub.json"),

  /** The DM-INTENT stub file (2026-09-11). Body → the intent
   *  `lib/dm-intent.ts` would have returned. The 1:1 DM surface has no
   *  verdict pipeline, so this one classifier is the whole seam, and
   *  behind one of its three values sits `inviteRecentPlayers` — a mass
   *  DM to 13-27 real people. Same argument as the extractor stub: a
   *  write path that can only be exercised by spending money is a write
   *  path nobody exercises. Absent or `{}` → every body classifies as
   *  `other`, which DMs nobody. */
  DM_INTENT_STUB_FILE: path.join(REPO_ROOT, ".e2e", "dm-intent-stub.json"),

  /** The PAYMENT-CLAIM stub file (2026-09-23). Body → the intent
   *  `lib/payment-claim.ts` would have returned for a player's DM ("paid",
   *  "paid_for_others", "other"). Behind "paid" sits the settle-directly
   *  write and a DM to the money collector. Absent or `{}` → `other`,
   *  which writes nothing. */
  PAYMENT_CLAIM_STUB_FILE: path.join(REPO_ROOT, ".e2e", "payment-claim-stub.json"),

  /** The MATCH-AVAILABILITY stub file (review of #336): DM body → the
   *  decision `lib/match-availability-classifier.ts` would have returned
   *  ("in" | "out" | "unclear"). Absent or `{}` → "unclear", which writes
   *  nothing. Both DM classifier stubs append each user turn they were
   *  asked about to `<file>.calls`. */
  MATCH_AVAILABILITY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "match-availability-stub.json"),

  /** The FEE-REPLY stub file (quoted-reply context S3): the money
   *  collector's reply → "yes" | "no" | "neither" from
   *  `lib/fee-confirm.ts`'s model. Behind "yes" sits the release of the
   *  squad's pay links. Absent or `{}` → "neither", which moves no money. */
  FEE_REPLY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "fee-reply-stub.json"),

  /** The PAIRING-REPLY stub file (2026-10-21): a club owner's reply to the
   *  partner-club pairing notice → "accept" | "decline" | "neither" from
   *  `lib/pairing-reply.ts`'s model. Absent or `{}` → "neither", which
   *  changes nothing. */
  PAIRING_REPLY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "pairing-reply-stub.json"),

  /** The ROSTER-SURVEY stub file (quoted-reply context S3): a check-in
   *  reply → "in" | "maybe" | "out" | "unclear". Absent or `{}` →
   *  "unclear", which saves nothing. Both record each user turn in
   *  `<file>.calls`, like the other DM classifier stubs. */
  ROSTER_SURVEY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "roster-survey-stub.json"),

  /** The VOLUNTEER-NAME stub file (2026-10-22): a nameless volunteer's
   *  reply to "what name should I list you under?" → "name:<name>" |
   *  "out" from `lib/volunteer-name-reply.ts`. Absent or `{}` → "other",
   *  which saves no name and asks again. */
  VOLUNTEER_NAME_STUB_FILE: path.join(REPO_ROOT, ".e2e", "volunteer-name-stub.json"),
  POOL_REPLY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "pool-reply-stub.json"),
  /** The club GROUP INVITE reply stub (10 Dec 2026, `lib/pool/invite-reply-reader.ts`):
   *  his reply to a club's "join our group?" question → "yes" | "no" |
   *  "later" | "neither" | "low:<answer>". Absent or `{}` → "neither". */
  INVITE_REPLY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "invite-reply-stub.json"),
  /** The CALL-OFF stub file (2026-10-29, `lib/calloff-reader.ts`): an
   *  organiser's untagged group message → "calloff", his DM reply to the
   *  offer → "yes" | "no". Absent or `{}` → no call-off and "other". */
  CALLOFF_STUB_FILE: path.join(REPO_ROOT, ".e2e", "calloff-stub.json"),
  /** The monthly reader (2026-10-29): `src/lib/monthly-reader.ts`. A body
   *  with no entry is read by the deterministic stand-in. */
  MONTHLY_READER_STUB_FILE: path.join(REPO_ROOT, ".e2e", "monthly-reader-stub.json"),
  /** The HQ squad reader (2026-10-29): `src/lib/hq-squad-reader.ts`. A
   *  multi-line HQ message's body → the model's raw answer; a body with no
   *  entry is "other" (not the squad). */
  HQ_SQUAD_READER_STUB_FILE: path.join(REPO_ROOT, ".e2e", "hq-squad-reader-stub.json"),
  PASTED_LIST_STUB_FILE: path.join(REPO_ROOT, ".e2e", "pasted-list-stub.json"),
  TEAM_ALSO_STUB_FILE: path.join(REPO_ROOT, ".e2e", "team-also-stub.json"),
  /** The PICK READER (2026-10-30): `src/lib/organiser-pick-reader.ts`. A
   *  reply to a bench pick round's body → the model's raw answer; a body
   *  with no entry is not a pick. */
  ORGANISER_PICK_READER_STUB_FILE: path.join(REPO_ROOT, ".e2e", "organiser-pick-reader-stub.json"),
  /** An organiser's DM answer to the coming month's draft (2026-10-29,
   *  `src/lib/month-seed-reply.ts`): body → the model's raw JSON answer. */
  MONTH_SEED_REPLY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "month-seed-reply-stub.json"),
  /** The collector's answer to the paid-claims list (2026-10-29,
   *  `src/lib/month-digest-reply.ts`): body → the model's raw JSON. */
  DIGEST_REPLY_STUB_FILE: path.join(REPO_ROOT, ".e2e", "digest-reply-stub.json"),

  /** The FAKE Stripe's world for club fee billing (slice B3,
   *  src/lib/stripe-billing-fake.ts): the calls the dev server made and the
   *  subscriptions and setup intents a spec says Stripe holds. Shared by
   *  the dev server and the specs through this one file. */
  BILLING_STRIPE_FILE: path.join(REPO_ROOT, ".e2e", "billing-stripe-fake.json"),

  /** The GEOCODE stub file (venue location, 2026-10-12): what "Google"
   *  answers for a venue text or a place id, and where a short map link
   *  "redirects". Read by src/lib/geocode-test-seam.ts, which under
   *  MT_TEST_MODE=1 never uses the real network at all: with no entry for
   *  a request, Google finds nothing and a short link is a 404. Every
   *  request the server makes is appended to `<file>.calls`. */
  GEOCODE_STUB_FILE: path.join(REPO_ROOT, ".e2e", "geocode-stub.json"),

  /** The club fee webhook's TEST signing secret. Specs sign fixture events
   *  with it locally; it is never a real Stripe secret. */
  BILLING_WEBHOOK_SECRET: "whsec_e2e_club_fee_test_only",

  /** WhatsApp group id of the seeded test org. */
  GROUP_ID: "e2e-test-group@g.us",

  /** The MatchTime WhatsApp number the server under test is given
   *  (self-join slice 4). Server-only in the app; the organiser spec
   *  asserts it never reaches a signed-out page, the sitemap or a JS
   *  bundle, and appears only on the signed-in owner's club page. */
  MATCHTIME_WA_NUMBER: "447700900555",

  /** SELF_JOIN_APPROVER_PHONES for the server under test (self-join slice
   *  6): the owner's approval DM for a linked group is queued to this
   *  number. A test number, never a real one. */
  APPROVER_PHONE: "447700900444",
} as const;

export const E2E_DB_URL = `postgresql://${E2E.DB_USER}:${E2E.DB_PASSWORD}@127.0.0.1:${E2E.DB_PORT}/${E2E.DB_NAME}`;
// MUST be "localhost", not 127.0.0.1 — Next 16 dev blocks cross-origin
// requests to its dev resources (/_next/*), and it treats localhost as
// its own origin. A 127.0.0.1 baseURL leaves every page stuck with no JS.
export const E2E_BASE_URL = `http://localhost:${E2E.APP_PORT}`;

/**
 * ABSOLUTE SAFETY RULE — the test suite must never touch a non-local
 * database. Throws unless the URL is a loopback Postgres URL and free
 * of any cloud-host markers.
 */
export function assertSafeTestDbUrl(url: string | undefined): asserts url is string {
  if (!url) {
    throw new Error(
      "e2e: no test DATABASE_URL set. Run the suite via `npm run test:e2e` " +
        "(which provisions the isolated embedded Postgres) — never directly.",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`e2e: test DATABASE_URL is not a valid URL: ${url}`);
  }
  const host = parsed.hostname;
  const ok = host === "127.0.0.1" || host === "localhost" || host === "::1";
  const banned = /supabase|pooler|amazonaws|neon|render|vercel|gcp|azure/i;
  if (!ok || banned.test(url)) {
    throw new Error(
      `e2e: REFUSING to run — DATABASE_URL host "${host}" is not a local ` +
        `loopback address. The e2e suite must never point at a remote/prod DB.`,
    );
  }
}

/** Full env block for the Next dev server under test AND the Playwright
 *  worker processes. Every var that could reach an external service is
 *  pinned to an inert value so a stray `.env` can never leak in. */
export function buildTestEnv(): Record<string, string> {
  // Opt-in "live LLM" seam: when MT_SIM_LIVE_LLM=1, the group-simulator
  // harness exercises the real Anthropic model instead of the deterministic
  // stubs. It pins all three stub-file vars empty (so the router, the
  // extractors and dm-qa all fall through to a real model), resolves the
  // DEVELOPER's key (ANTHROPIC_API_KEY_DEV) into the ANTHROPIC_API_KEY the
  // server under test reads, and propagates the flag into the Playwright
  // workers (where group.ts runs). When the flag is OFF (the default), the
  // returned env is byte-identical to the original stubbed configuration.
  const live = process.env.MT_SIM_LIVE_LLM === "1";
  const env: Record<string, string> = {
    // Pin the resolved ports for every child process (Playwright and its
    // workers, the dev server). run.ts and playwright.config.ts are
    // separate processes that would each derive the same pair from cwd,
    // but passing them explicitly means one run can only ever have one
    // answer — and it puts the ports in `env` where a debugger can see
    // them.
    [APP_PORT_ENV]: String(E2E.APP_PORT),
    [DB_PORT_ENV]: String(E2E.DB_PORT),
    DATABASE_URL: E2E_DB_URL,
    DIRECT_URL: E2E_DB_URL,
    MT_E2E_DATABASE_URL: E2E_DB_URL,
    AUTH_SECRET: E2E.AUTH_SECRET,
    AUTH_TRUST_HOST: "1",
    NEXTAUTH_URL: E2E_BASE_URL,
    NEXT_PUBLIC_APP_URL: E2E_BASE_URL,
    WHATSAPP_API_KEY: E2E.WHATSAPP_API_KEY,
    CRON_SECRET: E2E.CRON_SECRET,
    WA_CLOUD_APP_SECRET: E2E.WA_CLOUD_APP_SECRET,
    WA_CLOUD_VERIFY_TOKEN: E2E.WA_CLOUD_VERIFY_TOKEN,
    MT_TEST_MODE: "1",
    MATCHTIME_WA_NUMBER: E2E.MATCHTIME_WA_NUMBER,
    SELF_JOIN_APPROVER_PHONES: E2E.APPROVER_PHONE,
    MT_TEST_DM_QA_STUB: E2E.DM_QA_STUB,
    MT_TEST_ROUTER_STUB_FILE: E2E.ROUTER_STUB_FILE,
    MT_TEST_EXTRACTOR_STUB_FILE: E2E.EXTRACTOR_STUB_FILE,
    MT_TEST_DM_INTENT_STUB_FILE: E2E.DM_INTENT_STUB_FILE,
    MT_TEST_PAYMENT_CLAIM_STUB_FILE: E2E.PAYMENT_CLAIM_STUB_FILE,
    MT_TEST_MATCH_AVAILABILITY_STUB_FILE: E2E.MATCH_AVAILABILITY_STUB_FILE,
    MT_TEST_FEE_REPLY_STUB_FILE: E2E.FEE_REPLY_STUB_FILE,
    MT_TEST_PAIRING_REPLY_STUB_FILE: E2E.PAIRING_REPLY_STUB_FILE,
    MT_TEST_ROSTER_SURVEY_STUB_FILE: E2E.ROSTER_SURVEY_STUB_FILE,
    MT_TEST_VOLUNTEER_NAME_STUB_FILE: E2E.VOLUNTEER_NAME_STUB_FILE,
    MT_TEST_POOL_REPLY_STUB_FILE: E2E.POOL_REPLY_STUB_FILE,
    MT_TEST_INVITE_REPLY_STUB_FILE: E2E.INVITE_REPLY_STUB_FILE,
    MT_TEST_CALLOFF_STUB_FILE: E2E.CALLOFF_STUB_FILE,
    MT_TEST_MONTHLY_READER_STUB_FILE: E2E.MONTHLY_READER_STUB_FILE,
    MT_TEST_HQ_SQUAD_READER_STUB_FILE: E2E.HQ_SQUAD_READER_STUB_FILE,
    MT_TEST_PASTED_LIST_STUB_FILE: E2E.PASTED_LIST_STUB_FILE,
    MT_TEST_TEAM_ALSO_STUB_FILE: E2E.TEAM_ALSO_STUB_FILE,
    MT_TEST_ORGANISER_PICK_READER_STUB_FILE: E2E.ORGANISER_PICK_READER_STUB_FILE,
    MT_TEST_MONTH_SEED_REPLY_STUB_FILE: E2E.MONTH_SEED_REPLY_STUB_FILE,
    MT_TEST_DIGEST_REPLY_STUB_FILE: E2E.DIGEST_REPLY_STUB_FILE,
    // Phase 1 autonomous onboarding (bot-added → intro → YES → org).
    // ON for the suite so the flow is exercisable; prod keeps it OFF
    // until deliberately flipped (the route no-ops without it).
    ONBOARDING_AUTOSTART: "1",
    // The nightly `none`-bucket shadow sweep. ON for the suite, for the
    // same reason as the line above: prod keeps it behind a flag, but a
    // path the free suite cannot drive is a path nobody exercises — and
    // this one went five nights filing nothing while `gate.ts` rested its
    // containment argument on it (§1.4,
    // MDs/router-accuracy-2026-09-11.md). Nothing runs it implicitly: it
    // has one caller, `GET /api/cron/none-bucket-shadow`, and only
    // `e2e/api/none-bucket-shadow.spec.ts` calls that. What the flag does
    // reach is `bot-health`'s `none-shadow-stale` rule, which is the
    // whole point — the alert has to be provable in a test.
    NONE_BUCKET_SHADOW_ENABLED: "1",
    // Club fee billing (slice B1). ON for the suite so the quiet gate is
    // exercised end to end: every seeded club is "exempt" by the column
    // default (the Sutton FC shape), so every other spec runs through the
    // flag-on gates and must behave exactly as before, and
    // e2e/api/billing-quiet-gate.spec.ts pauses a club of its own. Prod
    // keeps it OFF; the flag-off queries are pinned byte for byte by the
    // unit tests (src/lib/__tests__/club-billing-gates.test.ts and the
    // route and cron tests beside them).
    BILLING_ENABLED: "1",
    // Club fee billing, slice B3: Stripe is the FAKE adapter (never calls
    // Stripe; needs MT_TEST_MODE=1 too, and refuses a live key), the
    // billing webhook verifies with a test-only secret, and the price, product,
    // tax rate and Portal configuration are dummy ids the fake never resolves
    // against Stripe.
    BILLING_STRIPE_FAKE: "1",
    MT_TEST_BILLING_STRIPE_FILE: E2E.BILLING_STRIPE_FILE,
    STRIPE_BILLING_WEBHOOK_SECRET: E2E.BILLING_WEBHOOK_SECRET,
    // Slice P2: every month's invoice item is made under the product with
    // the inclusive VAT rate (the price and Portal ids are retired).
    STRIPE_CLUB_PRODUCT_ID: "prod_e2e_club",
    STRIPE_CLUB_TAX_RATE_ID: "txr_e2e_vat",
    // Stripe's own retries are on, as production sets it (review L2: the
    // "it will be tried again" copy needs it explicitly on).
    BILLING_STRIPE_RETRIES: "1",
    // Pool L8: the Pi's invite-code job (link source A). ON for the suite
    // so a club where MatchTime is group admin exercises it; prod keeps it
    // OFF until the Pi build that knows the job is deployed. A club with no
    // botIsAdmin reading takes source B exactly as with the flag off.
    GROUP_INVITE_CODE_JOBS: "1",
    // Venue location: a dummy key (never a real one) so the lookup path
    // runs, and the stub file every "Google" answer comes from. With
    // MT_TEST_MODE=1 the seam never touches the network, key or no key.
    GOOGLE_MAPS_API_KEY: "e2e-dummy-maps-key-never-real",
    MT_TEST_GEOCODE_STUB_FILE: E2E.GEOCODE_STUB_FILE,
    // Deliberately inert — never let real keys load from any .env file.
    ANTHROPIC_API_KEY: "",
    // The owner's WhatsApp templates page reads Meta's list on every load;
    // without a token it says "not set" and calls nobody.
    WA_CLOUD_ACCESS_TOKEN: "",
    STRIPE_SECRET_KEY: "",
    STRIPE_WEBHOOK_SECRET: "",
    RESEND_API_KEY: "",
    EMAIL_FROM: "e2e@localhost.invalid",
    GOOGLE_CLIENT_ID: "e2e-dummy-google-client-id",
    GOOGLE_CLIENT_SECRET: "e2e-dummy-google-client-secret",
  };
  if (live) {
    // PINNED EMPTY, NOT DELETED. The child is spawned with
    // `{ ...process.env, ...thisOverlay }` (run.ts) and Playwright's
    // webServer merges the same way, so DELETING the key here only
    // removes it from the overlay — a stub flag already in the
    // orchestrator's own environment survived into the dev server and
    // the "live" sweep ran entirely off the stub. An empty string
    // overrides it, and every reader's check is a plain truthiness test.
    // helpers/live-llm.ts asserts the result rather than trusting it.
    //
    // THIS ONE PINS `dm-qa.ts`'s scoped-answer stub, and nothing else.
    // (It used to pin `analyzeBatch` too, under the old
    // `MT_TEST_LLM_STUB_FILE` name; §10 step 8 deleted that reader and
    // this PR renamed the variable to say what is left.) A "live"
    // DM-Q&A sweep that echoed the scoped context back would prove
    // nothing about the model. The two seams that decide a WRITE are
    // pinned below.
    env.MT_TEST_DM_QA_STUB = "";
    // Same reasoning, for the router: a "live" sweep must not be able to
    // read a canned route out of a file, and must not be able to have
    // the floor or step 7's route ownership flipped by one either
    // (`RouterStubConfig.floor`, `engineRoutes`). Pinned empty, not
    // deleted.
    env.MT_TEST_ROUTER_STUB_FILE = "";
    // And for the extractor (§10 step 6). A "live" sweep that could read
    // canned FACTS out of a file would be grading its own answer key —
    // the trap `e2e/corpus/README.md` warns about under "Do not
    // 'record' stubs from a live run". Pinned empty, not deleted, for
    // the same reason as the two above.
    env.MT_TEST_EXTRACTOR_STUB_FILE = "";
    // And for the DM surface's only classifier (2026-09-11). A "live"
    // DM sweep that could read a canned intent out of a file would be
    // grading its own answer key in front of a mass DM. Pinned empty,
    // not deleted, for the same reason as the three above.
    env.MT_TEST_DM_INTENT_STUB_FILE = "";
    // And for the player payment-claim classifier (2026-09-23), which
    // sits in front of a DM to the money collector. Pinned empty, not
    // deleted, for the same reason.
    env.MT_TEST_PAYMENT_CLAIM_STUB_FILE = "";
    // And for the match-availability classifier, which writes to a squad.
    env.MT_TEST_MATCH_AVAILABILITY_STUB_FILE = "";
    // And for the fee-reply (pay links) and roster check-in classifiers
    // (quoted-reply context S3).
    env.MT_TEST_FEE_REPLY_STUB_FILE = "";
    env.MT_TEST_PAIRING_REPLY_STUB_FILE = "";
    env.MT_TEST_ROSTER_SURVEY_STUB_FILE = "";
    // And for the nameless volunteer's name reply (2026-10-22), which
    // saves a name and puts him in a squad.
    env.MT_TEST_VOLUNTEER_NAME_STUB_FILE = "";
    env.MT_TEST_POOL_REPLY_STUB_FILE = "";
    // And for the club group invite reply reader (10 Dec 2026), which
    // answers a club's "join our group?" question from his reply.
    env.MT_TEST_INVITE_REPLY_STUB_FILE = "";
    // And for the untagged call-off reader (2026-10-29), which DMs an
    // organiser and, on his yes, cancels a game.
    env.MT_TEST_CALLOFF_STUB_FILE = "";
    env.MT_TEST_MONTHLY_READER_STUB_FILE = "";
    env.MT_TEST_HQ_SQUAD_READER_STUB_FILE = "";
    env.MT_TEST_PASTED_LIST_STUB_FILE = "";
    env.MT_TEST_TEAM_ALSO_STUB_FILE = "";
    env.MT_TEST_ORGANISER_PICK_READER_STUB_FILE = "";
    env.MT_TEST_MONTH_SEED_REPLY_STUB_FILE = "";
    env.MT_TEST_DIGEST_REPLY_STUB_FILE = "";
    // THE KEY A LIVE SWEEP SPENDS IS THE DEVELOPER'S, NOT PRODUCTION'S.
    //
    // This line used to forward the orchestrator's own production key,
    // and that single forward is how ~18,500 harness calls landed on the
    // same bill as the 77 the live bot made in September
    // (MDs/llm-spend-september-2026.md). The server under test still
    // reads ANTHROPIC_API_KEY, and nothing in `src/` changes, because the
    // same modules serve production. The VALUE behind that name is
    // resolved here, by the caller, from ANTHROPIC_API_KEY_DEV.
    //
    // It refuses rather than falling back. A live run with no dev key
    // stops here, loudly, instead of quietly spending the production
    // key and hiding the cost of running MatchTime all over again.
    env.ANTHROPIC_API_KEY = requireDevApiKey("a LIVE e2e run (MT_SIM_LIVE_LLM=1)");
    env.MT_SIM_LIVE_LLM = "1";
    // The pipeline's remaining flags, forwarded ONLY on a live run.
    //
    // This is how "the corpus, with the pipeline configured THIS way"
    // becomes runnable: the same 47 incident cases, the same real model,
    // the real router in front, scored against the same baseline. A
    // stubbed run could not answer it — stubbing the router means
    // choosing the routes, which is assuming the conclusion.
    //
    // Live only, deliberately. A stubbed run has no key, so the router
    // fails on every batch; the flags would read as on and mean nothing.
    //
    // ── THE LIST CHANGED TWICE ON 2026-09-06 (§10 step 8) ────────────
    //
    // `ROUTER_GATE_ENABLED` and `ATTENDANCE_ENGINE_ENABLED` LEFT it,
    // because they were deleted from `pipeline/gate.ts`. Both were
    // reverts and the thing they reverted to was `analyzeBatch`; with it
    // gone, `ATTENDANCE_ENGINE_ENABLED=0` would have meant nobody at all
    // handles `self_att` / `other_att` / `offer` / `unsure`, which is a
    // kill switch for the core write path wearing the name of a tuning
    // lever. Forwarding a name nothing reads would look like an arm of a
    // sweep that cannot exist.
    //
    // STEP 7'S FOUR JOINED it, and their sense INVERTED with the same
    // change: they now default ON, so forwarding them is how a sweep
    // turns a route OFF — the "MatchTime goes quiet on questions and an
    // operator is told" arm, which is a survivable degradation and the
    // reason those four were kept when the other two were deleted.
    //
    // Still forwarded ONLY when the operator set them, so an unmodified
    // `npm run test:corpus:live` is unchanged.
    for (const flag of [
      "ROUTER_GATE_FLOOR_ENABLED",
      "NONE_BUCKET_SHADOW_ENABLED",
      "QUESTION_ENGINE_ENABLED",
      "BALANCER_ENGINE_ENABLED",
      "SCORE_ENGINE_ENABLED",
      "ADMIN_OPS_ENGINE_ENABLED",
    ]) {
      if (process.env[flag]) env[flag] = process.env[flag]!;
    }
    // Cost metering (e2e/replay/meter.ts): the server's Anthropic SDK is
    // pointed at a local proxy that forwards every call verbatim and
    // banks the `usage` block, so a sweep can report MEASURED cost
    // against §8.2 without editing anything under src/.
    //   MT_REPLAY_METER_PORT   — the replay spec owns the proxy.
    //   MT_E2E_LIVE_METER_PORT — run.ts owns it, for every live run, so
    //                            that "no call was ever made" is a fact
    //                            the orchestrator can state rather than
    //                            a possibility nobody checked.
    const meterPort = process.env.MT_REPLAY_METER_PORT || process.env.MT_E2E_LIVE_METER_PORT;
    if (meterPort) {
      env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${meterPort}`;
      if (process.env.MT_REPLAY_METER_PORT) env.MT_REPLAY_METER_PORT = process.env.MT_REPLAY_METER_PORT;
      if (process.env.MT_E2E_LIVE_METER_PORT)
        env.MT_E2E_LIVE_METER_PORT = process.env.MT_E2E_LIVE_METER_PORT;
    }
  }
  return env;
}

/**
 * The CLUB REHEARSAL's server-only env (e2e/rehearsal/), empty unless a
 * rehearsal was asked for with MT_REHEARSAL_SCENARIO.
 *
 * It loads `e2e/rehearsal/clock-shim.cjs` into the Next dev server, which
 * moves the server's "now" by the offset the runner writes to
 * REHEARSAL_CLOCK_FILE before each step, so a fortnight of a club's life
 * can be replayed in minutes against routes that read `new Date()`.
 *
 * Given to the WEB SERVER only (playwright.config.ts), never copied into
 * the Playwright workers' environment: the runner keeps the real clock and
 * computes the simulated one itself.
 */
export const REHEARSAL_CLOCK_FILE = path.join(REPO_ROOT, ".e2e", "rehearsal-clock.json");

export function rehearsalServerEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  if (!env.MT_REHEARSAL_SCENARIO) return {};
  const shim = path.join(REPO_ROOT, "e2e", "rehearsal", "clock-shim.cjs");
  const existing = env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ` : "";
  return {
    NODE_OPTIONS: `${existing}--require ${JSON.stringify(shim)}`,
    MT_REHEARSAL_CLOCK_FILE: REHEARSAL_CLOCK_FILE,
  };
}
