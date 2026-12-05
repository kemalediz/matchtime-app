# MatchTime e2e + API integration suite

Playwright suite that drives the real Next.js app (browser flows) and the
bot-facing API routes against a **fully isolated local test database** —
prod is never touched, no WhatsApp message is ever sent (the Pi bot is not
in the loop; `BotJob` / instruction rows are asserted instead), and the
LLM is stubbed.

## Running

```bash
npm run test:e2e            # full suite, in parts (provisions everything itself; see below)
npm run test:e2e -- web/pay.spec.ts   # one file; args forwarded to playwright
npm run test:e2e:web        # every web spec, in batches (see below)
npm run test:e2e:ui -- web/pay   # Playwright UI mode; a spec filter is required
npm run test:sim            # just the group-simulator scenario matrix (e2e/sim/)
```

### Production server, batches and the memory floor (4 Dec 2026)

`next dev` grew past 10 to 12 GB on Windows during the web specs and
starved every other session; `--max-old-space-size` did not hold it. So:

- **Which server** (`serverModeForRun` in `e2e/helpers/server-mode.ts`):
  web specs, batched or run on their own, get the production build; api/,
  sim/ and a mixed selection keep `next dev`. It is
  decided from the spec files the arguments RESOLVE to, matched the way
  Playwright matches them (`e2e/helpers/selection.ts`): `web/play` selects
  every `web/play-*` spec, `play-signup` among them, so it gets `next dev`.
  The web
  specs on `NEEDS_DEV_SERVER` (every web spec that reaches the analyze or
  dm-reply route) always get `next dev`, in a batch of their own, because
  `next start` sets `NODE_ENV=production` and `stubSeamAllowed()` then
  refuses the who-is-who stub. `MT_E2E_SERVER=dev|prod` overrides the
  rest. Every run, whatever its server, gets the memory floor, the by-pid
  sweep and the `pg_ctl` stop.
- **The production build.** run.ts runs `next build`
  into `.e2e/next` (never `.next`, so a developer's build is safe) with the
  server's own test env, once, after the seed, and reuses it while the
  sources and that env are unchanged (`e2e/helpers/server-mode.ts`;
  `MT_E2E_FORCE_BUILD=1` rebuilds). Playwright's `webServer` then runs
  `next start`. Every server-side env var, the LLM stub files and the empty
  `ANTHROPIC_API_KEY` included, is still read at request time from the same
  `buildTestEnv()` overlay; only `NEXT_PUBLIC_*` is inlined at build time.
  The build itself never sees a model key.
- **The unscoped `npm run test:e2e` runs the full suite in parts**
  (`planFullSuite` in `e2e/helpers/selection.ts`), never on one server:
  api/, rehearsal/ and sim/ one folder per run on `next dev`, then web/ in
  exactly the batches `npm run test:e2e:web` uses (same numbering, so a
  failed one re-runs with `npm run test:e2e:web -- --start <n> --end <n>`).
  Every part gets a fresh server and Postgres, stopped by pid and `pg_ctl`
  before the next part starts, and the memory floor is checked before each
  part and sampled during it. A failed part does not stop the rest; one
  summary at the end lists every part, and the run exits 1 if any part
  failed (3 on a memory stop). Playwright flags are forwarded to every part
  (`npm run test:e2e -- --grep pay`; each part has `--pass-with-no-tests`).
  `--list` still runs as one: it starts no server. The interactive flags
  (`--ui`, `--ui-host`, `--ui-port`, `--debug`) are refused without a spec
  filter, and in batch and full-suite mode: an interactive run serves every
  spec it selects from one dev server. Give it a filter:
  `npm run test:e2e:ui -- web/pay`, or `npm run test:e2e -- web/pay.spec.ts --debug`.
- **Web specs run in batches**: `npm run test:e2e:web` runs `e2e/web` 8
  files at a time (`--size 4`, `--start 6` to resume, `--end 6` to stop
  after one; `--batch web/pool-offer.spec.ts` runs one file through the
  same path, `--batch web/play` the files a filter selects), each batch
  with a fresh server and a fresh embedded Postgres. Playwright's own flags
  go after `--` (`npm run test:e2e:web -- -- --grep pay`); a flag before
  it is refused, so it can never swallow a folder. Every batch runs with
  `--pass-with-no-tests`, so a `--grep` that matches nothing in one batch
  does not fail it. The `NEEDS_DEV_SERVER` specs come last, in batches of
  their own, and those batches are smaller: **3 files by default**
  (`--dev-size 2`, or `MT_E2E_DEV_BATCH_SIZE=2`, which the unscoped full
  suite reads too). `next dev` grows to several GB over a batch while the
  production server stays near 0.3 GB, so a dev batch of 8 could not stay
  over the memory floor. Every rerun and resume command names
  `--dev-size`, the default too, so it runs the same batches in a shell
  with a different `MT_E2E_DEV_BATCH_SIZE`.
  After every batch, whatever this run left alive is killed by pid
  (`e2e/helpers/procs.ts`), including the orphaned Postgres `io_worker`
  child that used to hold the db port on Windows. Ownership is never the
  binary's path (a worktree with an empty node_modules runs the main
  checkout's next and Postgres): the server is this run's by pid (seen
  under this run's Playwright child), and Postgres by this checkout's
  `.e2e/pgdata` on the postmaster's command line, plus the children of the
  dead postmaster `postmaster.pid` still names. Postgres is stopped with
  `pg_ctl stop -m fast` first, so its children exit cleanly, never through
  embedded-postgres's `stop()` (`taskkill /f /t` by pid on Windows, which
  left orphaned `io_worker`s holding the cluster's shared memory). The
  run, the isolation probe and the isolation tests share that one start
  and stop path (`e2e/helpers/pg-stop.ts`). An unbatched run whose
  selection resolves to more than 8 web specs, or more than a dev batch of
  `NEEDS_DEV_SERVER` specs, is refused, whatever the filter's spelling
  (`MT_E2E_UNBATCHED=1` overrides).
- **The memory floor**: the run checks free system memory before every
  batch and every 2 s during the build and each batch, and stops (exit 3,
  the running child's tree killed) once it has stayed under 6 GB for about
  30 s (Hyper-V Dynamic Memory adds memory as demand rises;
  `MT_E2E_MIN_FREE_GB` changes the floor). Each batch reports the Next
  server's peak memory, sampled every 3 s.

That single command:

1. Resolves **this checkout's ports** and prints them, takes the
   per-checkout run lock, and refuses to start if either port is held by
   anything it did not start (see *Isolation* below).
2. Starts an **embedded Postgres** (binaries from the `embedded-postgres`
   npm package — no Docker, no system Postgres) on this checkout's db
   port, data dir `.e2e/pgdata` (gitignored, persists between runs for
   speed).
3. `prisma db push` (this repo's schema-sync mechanism) + seeds the
   fixture world (`e2e/helpers/seed.ts`) via tsx.
4. Writes `.env.e2e` (gitignored) documenting the test DB URL and ports.
5. For a web run, makes (or reuses) the production build in `.e2e/next`.
   Then runs Playwright; its `webServer` boots `next start` (web) or
   `next dev` (api/, sim/, `NEEDS_DEV_SERVER`) on this checkout's app port
   with a pinned env (`e2e/helpers/env.ts → buildTestEnv()`).
6. Kills any leftover server process by pid and stops the embedded
   Postgres (`pg_ctl stop`, then a by-pid sweep).

`npx playwright test` directly is **blocked** (the config throws unless
launched through the orchestrator) so the suite can never run against an
unprovisioned/ambient `DATABASE_URL`.

### Isolation — two checkouts can run the suite at the same time

Everything the suite owns is per-checkout, including the ports, so a
second worktree (another agent, a clone, a `git worktree`) needs no
coordination and no ritual.

- **Ports are derived from the checkout's absolute path**
  (`e2e/helpers/ports.ts`): `3105 + slot` for Next, `54311 + slot` for
  Postgres, where `slot` is a SHA-256 of the path modulo 200. Derived
  rather than dynamically allocated so a run is **reproducible** — the
  same checkout always gets the same pair, `psql` keeps working, and a
  failure can be re-run against the same world — and so there is no
  "find a free port, then bind it" race.
- **Every run says where it lives**, first thing:

  ```
  [e2e] checkout /Users/you/Projects/matchtime
  [e2e] app  http://localhost:3187  (slot 82 of 200)
  [e2e] db   127.0.0.1:54393  (slot 82 of 200)
  ```

  Quote those lines next to any number a run produces.
- **Nothing is ever adopted.** `e2e/helpers/preflight.ts` aborts the run
  before any side effect if: anything is listening on the app port; a
  Postgres on the db port reports a `data_directory` that is not this
  checkout's `.e2e/pgdata`; or `.e2e/run.lock` is held by a live pid.
  `playwright.config.ts` sets `reuseExistingServer: false` as the second
  lock on the same door. The one case that still reuses a running
  cluster is a crashed run of **this** checkout, proven by reading its
  data directory back off the server.
- **Two checkouts can still hash to the same slot** (1 in 200). That is
  the case the refusals above exist for: it fails loudly and names the
  escape hatch. `MT_E2E_APP_PORT` / `MT_E2E_DB_PORT` override either
  port for one run; `MT_E2E_RUN_LOCK` moves the lock file.
- **This is tested, not asserted.** `e2e/helpers/isolation.test.ts`
  stands up two real checkouts with two real databases at the same time
  and checks neither can see the other's rows, and drives `e2e/run.ts`
  at a port somebody else holds to check that it stops. It runs in
  `npm run test:unit`.

### Safety model (read before changing anything)

- `assertSafeTestDbUrl` gates every DB-touching entry point: the URL must
  be loopback and must not contain any cloud-host marker (`supabase`,
  `pooler`, `amazonaws`, …). The worktree's `.env` (prod) is never read:
  the web server is spawned with every sensitive var explicitly pinned —
  `DATABASE_URL`/`DIRECT_URL` → embedded DB, `ANTHROPIC_API_KEY`/
  `STRIPE_SECRET_KEY`/`RESEND_API_KEY` → empty, `AUTH_SECRET`/
  `WHATSAPP_API_KEY` → test-only values. A prod-configured server would
  401 every API spec and reject every test-minted magic link.
- All seeded phones are in the UK reserved-fictitious range
  (`07700 900xxx`); all emails end `@e2e-test.invalid`.
- **A live run spends the DEVELOPER's key, never production's.** With
  `MT_SIM_LIVE_LLM=1`, `buildTestEnv()` resolves `ANTHROPIC_API_KEY_DEV`
  into the `ANTHROPIC_API_KEY` the server under test reads, and
  `run.ts` drops the production key from its own process right after
  loading `.env` so no child can inherit it. A live run with no dev key
  refuses; it does not fall back. A stubbed run needs no key at all.
  Why the two are separate, and what to put in `.env`:
  `MDs/dev-vs-production-api-keys.md`.

### Test-only seams in prod code (inert unless the env flag is set)

| Seam | File | Activation |
|---|---|---|
| **Router stub** — `gateBatch` reads the route (and the step-5/6/7 flags) out of a JSON file instead of calling Haiku | `src/lib/pipeline/gate.ts`, `src/lib/pipeline/route-flags.ts` | `MT_TEST_ROUTER_STUB_FILE` |
| **Extractor stub** — every extractor returns canned RAW JSON (so `parseFacts` still runs for real), or throws a real 529 | `src/lib/pipeline/extractor-stub.ts` | `MT_TEST_EXTRACTOR_STUB_FILE` |
| Per-request flag override for a LIVE A/B — `x-mt-engine-routes` | `src/lib/pipeline/route-flags.ts` | `MT_TEST_MODE=1` |
| Clock override for scheduler windows — `x-test-now` header on `/api/whatsapp/due-posts` | `src/app/api/whatsapp/due-posts/route.ts` → `computeDuePosts(groupId, nowOverride?)` | `MT_TEST_MODE=1` |
| DM-Q&A stub — `answerScopedQuestion` returns the SCOPED CONTEXT itself instead of calling Anthropic, so specs assert the no-leak guarantee structurally (no raw phone digits ever enter the model's context; 📵 flags admin-only) | `src/lib/dm-qa.ts` | `MT_TEST_DM_QA_STUB` |
| ~~LLM stub — `analyzeBatch` reads verdicts from a JSON file~~ | ~~`src/lib/message-analyzer.ts`~~ | **GONE (§10 step 8)** |

**The verdict seam is gone and so is the name it shared.** §10 step 8
(2026-09-06) deleted `analyzeBatch`, `SYSTEM_PROMPT` and `AnalysisVerdict`;
the port that followed deleted `setLlmStub`, `StubVerdict` and `verdict:` with
them. `MT_TEST_LLM_STUB_FILE` had been doing two jobs — the verdict file's path
AND `dm-qa.ts`'s stub flag, which only ever tested it for truthiness — so the
surviving half was renamed **`MT_TEST_DM_QA_STUB`** (`src/lib/dm-qa.ts`,
`e2e/helpers/env.ts`, `e2e/helpers/live-llm.ts`). Same behaviour, a name that
says what it does.

**`npm run test:e2e` is green.** Measured on 2026-09-08:

```
0 failed · 279 passed · 80 skipped · 0 did not run
```

Before the port off the verdict seam, on the same commit range:

```
40 failed · 150 passed · 80 skipped · 82 did not run   (1.7m)
```

The last red spec was **`e2e/sim/corpus.spec.ts`**, the stubbed incident-corpus
sweep, whose 36 cases still carried the deleted verdict seam's blocks, which
nothing read. It was left red rather than skipped or re-baselined because porting it
needed a DECISION about what a HISTORICAL stub — "the verdict the model actually
emitted on the day" — means once the component that erred is deleted. That decision was taken on 2026-09-08 and is written up
in `e2e/corpus/README.md`: routes + facts per message, ten of the eleven
`historical` cases transcribed and kept in CI, one moved to live-only because
the READING of its message was the incident. Every one of the 36 carries an
`adjudication` block giving the verdict and the reason at the case.

Two files were **inverted** rather than ported, because what they asserted is
genuinely gone: `sim/attendance-engine-overload.spec.ts` (the analyzer no longer
takes a failed batch — the writes are LOST, and the sweep now prints a loss rate)
and `sim/router-gate.spec.ts`'s gate-off case (`ROUTER_GATE_ENABLED` was deleted
with the analyzer it reverted to).

**Two tests are marked `test.fail()` against real defects this port found**, so
the suite stays green while the bugs stay loud:
`sim/guest-name-ask.spec.ts` (the one-ask-per-player dedupe has no writer, so
MatchTime nags) and `api/pasted-roster.spec.ts` (a paste peels the whole message,
so an OUT beside a paste is swallowed). Each carries the full account at its
site.

### Architecture notes

- **Prisma stays out of the Playwright process.** The Prisma 7 generated
  client is ESM-TS (`import.meta`) that Playwright's transpiler can't
  load. Seeding runs under tsx (`e2e/helpers/seed-cli.ts`, invoked by
  `resetDb()`); spec-side DB asserts use plain `pg`
  (`e2e/helpers/test-db.ts`). Server libs that import Prisma are tested
  under tsx too (`e2e/helpers/lib-tests.ts`).
- **Auth**: fixtures mint real magic-link tokens (`signMagicLinkToken`
  with the test `AUTH_SECRET`) and drive `/r/<token>` — the same path a
  player tapping a WhatsApp link takes. `signInAs(page, U.x)` /
  `asAdmin` / `asPlayer` / `asCollector`.
- **Determinism**: one worker, serial files; specs that mutate state
  `resetDb()` in `beforeAll`. Fixture ids are constants
  (`e2e/helpers/constants.ts`).

## Coverage map

### Covered — web (browser)

| Area | Spec | Asserts |
|---|---|---|
| Magic-link login | `web/auth.spec.ts` | valid token → session + nextPath redirect; expired + garbage token → error state, no session; session persists |
| Pay page | `web/pay.spec.ts` | 3 methods render; exact per-method totals (£8 → bank £8.33 / card £8.41 / direct £8); quantity stepper reprices (×2 → £16.45/£16.61/£16); card click reaches Stripe boundary (error surfaced, Stripe never driven); **pay-directly: direct-pending set + exactly ONE collector DM even on repeat taps** (e013b6d); already-paid state |
| Collect page | `web/collect.spec.ts` | collector excluded from roster; **NET base×qty shown, not gross** (6b2de3f); paid/unpaid/direct-pending states; Refresh button (8d445d2); mark-received flips to paid; access control (player bounced, admin allowed) |
| Rate page | `web/rate.spec.ts` | submit ratings + MoM → rows land + redirect to stats; **stale-playerId guard: player deleted after page load → no 500, survivors' ratings land** (P2003 regression; the guard itself was added in this change) |
| Admin → Players | `web/admin-players.spec.ts` | provisional NEW row shows name at 390px (zero-width collapse regression); add-by-name dedup (existing unique name reused, ambiguous "Omar" creates fresh); merge flow deletes the duplicate; no horizontal overflow at mobile width |
| Admin → Settings/Activities | `web/admin-settings.spec.ts` | money-collector picker; payment-method toggle persists (UI → DB → reload → pay page gating); mobile no-overflow on settings + activities |
| Stats | `web/stats.spec.ts` | renders for a player with season data; works for a phone-less guest via magic link |

### Covered — bot/analyzer API (LLM stubbed)

| Area | Spec | Asserts |
|---|---|---|
| Analyzer apply path | `api/analyzer.spec.ts` | IN → CONFIRMED (react ✅); IN on full squad → BENCH (🪑, capacity respected); OUT → DROPPED + open BenchSlotOffer; **third-party BENCH demote** (CONFIRMED→BENCH, slot freed, exactly one row, no offer, no dup announce); **bench-demote safety net** (reply claims move, no registerFor → server synthesises the demote); waMessageId dedupe |
| DM reply | `api/dm-reply.spec.ts` | opt-out keyword → `ratingDmOptOut` set + ack BotJob only after write; re-opt-in clears; unknown sender ignored with zero writes |
| Scheduler | `api/due-posts.spec.ts` | morning rate-DMs to all confirmed players EXCEPT opted-out; evening reminders skip opted-out AND already-rated (clock pinned via x-test-now) |
| Dedup helper + squad-from-list | `api/resolve-and-pricing.spec.ts` → `helpers/lib-tests.ts` (tsx) | `findExistingOrgMember`: phone wins, alias hit, unique exact, unique fuzzy (single word only), typed surname→null, ambiguous→null, unknown→null; `normaliseName`; `resolveOrProvisionSquadName` reuse vs provision |
| Fee math | `api/resolve-and-pricing.spec.ts` | `totalForMethod`/`priceMethods`/`platformFeePence` against hardcoded oracles |

### Covered — group simulator (`e2e/sim/`, the WhatsApp regression net)

A **virtual WhatsApp group** abstraction (`e2e/sim/group.ts`) spins up a
fresh org + roster + match(es) per scenario and drives the REAL pipeline
end-to-end: post a message (with the verdict the LLM *would* emit, or an
inferred one for plain "in"/"out"), then assert the bot's react/reply,
every queued group post + DM (BotJob rows) and the DB end-state.

```ts
const g = await createGroup(request, db, {
  maxPlayers: 8,
  attendance: [{ key: "owner", status: "CONFIRMED" }, …],   // initial state
  features: { attendance: false, squadFromList: true },      // org flags
  completedMatch: { daysAgo: 1, confirmedKeys: […], teams: {…} },
});
const r = await g.post("pete", "in");                 // or .postBatch([...])
r.react; r.reply; r.groupPosts; r.dms;                // what the bot did
await g.confirmed(); await g.bench(); await g.dropped(); await g.openOffers();
await g.dm("pete", "YES");                            // 1-1 DM path
await g.reaction(msgId, "👍", "henry");               // offer-claim reaction
await g.pollVote({ waMessageId, voterKey, optionName }); // MoM/payment poll
await g.duePosts(londonAt(0, 8, 30));                 // scheduler at a pinned clock
await g.botAdded({ … });                              // the bot-added event
```

Default roster: 16 members with phones (owner + 2 admins + 13 players),
2 without a number on record, 1 @lid-only member. Phones/ids are
allocated per-process so groups never collide; specs `resetDb()` once in
`beforeAll` and share a memoized group per serial describe-block
(re-`attach(request)`ed each test — the fixture context is per-test).

| Area | Spec | Scenarios |
|---|---|---|
| Attendance | `sim/attendance.spec.ts` | IN→CONFIRMED; the filling IN posts ONE squad-complete announcement; IN at capacity→BENCH; OUT→DROPPED + open BenchSlotOffer; in-group bench claim (benchConfirmation) → promoted + offer resolved + announce; admin "move X to bench" → demote, slot freed, NO offer, no dup announce; benched player's own IN → promoted when a slot is free; **banter "X is out" while X chats → NOT dropped, bot silent**; third-party OUT for an absent player honoured; OUT from a non-registered player → silent; DM "YES" claims the offer (ack + announce), late claimer misses; 👎 reaction no-op, 👍 reaction claims |
| Squad messaging | `sim/squad-post.spec.ts` | burst of mixed messages collapses to ONE windowed "latest squad and bench" post; bench ALWAYS listed; stale single reply re-canonicalised (count + "slots open" + "need N more" prose recomputed); never "full + slot open"; never a total above the cap; never "X moves up from the bench" while X is benched; raw-digit pushnames never surface (provisioned as "New player") |
| Recruit | `sim/recruit.spec.ts` | explicit shortage from an admin → invite DMs to recent non-responders with phones (idempotent per match); "list the players" NEVER recruits; non-admin → 🔒; full squad → DMs nobody |
| Q&A / privacy | `sim/qa.spec.ts` | "who's on the bench?" → bench rewritten from DB; leaderboard replies pass through verbatim; DM "what's X's number?" → context contains ZERO phone digits + no 📵 flags for non-admins; "who's missing a number?" → 📵 flags for admins only, still digit-free; group "dm me …" → 📩 + private scoped answer; "my stats" (topic `my_stats`) → 📊 + ONE personal magic-link DM, to the asker only |
| Opt-out | `sim/optout.spec.ts` | "stop messaging me about ratings" → flag set, ack only AFTER the write; morning rate-DM loop + evening reminder loop both skip opted-out (and already-rated); re-opt-in clears |
| Score + MoM | `sim/score-mom.spec.ts` | chat score with CUSTOM team labels (Bibs/Skins → redScore/yellowScore) → COMPLETED + Elo applied; non-participant non-admin refused silently; `/api/whatsapp/score` route; MoM poll vote recorded / re-vote replaces / self-vote refused / un-vote clears |
| Squad-from-list | `sim/squad-from-list.spec.ts` (+ `sim/squad-from-list-lib.ts` under tsx) | pasted lists archived to GroupMessage with the analyzer out of the loop; attendance verdicts dropped when attendance is OFF (stats-Q&A on); paste → squad built via `attributeDiffs` → alias learning ("~T" → Tharan) → `finaliseSquadForMatch` (existing members + aliases reused, unknown → provisional, **ambiguous → NEW provisional never a guess**, reserves → BENCH) |

Known sim-coverage limits (LLM-classification itself is out of scope by
design): the squad-from-list LLM *extraction* call, the in-group
"who's missing a number?" answer (generated by the model from 📵 flags
in its context — the DM path's context flags ARE asserted), and rating
submission with a merged-away player (covered in `web/rate.spec.ts`).

### Club rehearsal (`e2e/rehearsal/`): a club's fortnight, before it goes live

Plays a whole club, its groups and its people against this same isolated
stack, from a scenario file, and writes a transcript of every message in and
everything MatchTime did: posts per group, admin-group posts, DMs, reactions,
the list poster and team sheet images, and database changes.

```bash
MT_REHEARSAL_SCENARIO=e2e/rehearsal/examples/riverside.scenario.json \
  npx tsx e2e/run.ts rehearsal/
# transcript: .e2e/rehearsal-out/transcript.html (+ .md, run.json, graphics/)
# MT_REHEARSAL_OUT=<dir> writes it somewhere else.
```

- **Format**: `scenario.ts` (club, settings, groups, people, a timeline of
  messages, DMs, votes, rating-page submissions and setup steps). The example
  is entirely fictional. A real club's scenario, built from its chat exports,
  belongs outside the repo with its outputs: never commit one.
- **Clock**: the Next server runs with `clock-shim.cjs`, which moves its
  `Date` to each tick's simulated time (`MT_REHEARSAL_CLOCK_FILE`), so the
  analyze route, crons and libraries that read `new Date()` see the
  fortnight. Crons fire on their `vercel.json` schedule (`clock.ts`); the
  emulated Pi batches the players' group every ten minutes like the real one.
- **Stand-ins**: the website sign-up, the settings page and the admin-group
  link button are database writes, each labelled `STAND-IN` in the transcript.
  Everything else goes through the real routes.
- **Stubbed (default)**: chat gets no route (silence); plain in/out gets the
  obvious one; scripted steps say theirs (`route`/`facts`, or `stub`). The
  transcript says plainly that this does not prove the model's behaviour.
- **Live** (`REHEARSAL_LIVE=1`): the developer key only, refused without it.
  It costs money: ask Kemal first. A stubbed run prints the call count and an
  estimate for one live pass in its summary.
- Skipped unless `MT_REHEARSAL_SCENARIO` is set. Pure parts are unit tested
  (`e2e/rehearsal/*.test.ts`, in `npm run test:unit`).

### DEFERRED (known gaps — next wave candidates)

- **Stripe webhook flow** (`/api/stripe/*`): checkout completion →
  `paidAt`, Connect onboarding. Needs `stripe-cli` fixtures or signed
  payload replay; nothing here drives Stripe.
- **Bench-confirmation residue**: the scheduler's bench-PROMPT posting
  and the expiry sweep chaining to the next bencher (the claim paths —
  👍/👎 reaction, DM YES/NO, in-group benchConfirmation — are now
  covered in `sim/attendance.spec.ts`).
- **Collector fee capture via chat** (`handleCollectorFeeReply`): "£8
  each" → fee set + links released (deterministic, good candidate).
- **Team generation / balancer / colour-swap / team-swap seatbelts** in
  the analyzer route.
- **Match completion cron** (`/api/cron/complete-matches`, MoM
  announcement; score capture + Elo now covered in
  `sim/score-mom.spec.ts`).
- **Squad-from-list EXTRACTION cron** (`/api/cron/extract-squads`) — the
  LLM extraction itself; the deterministic chain after it is covered in
  `sim/squad-from-list.spec.ts`.
- **Roster survey** flows; **group-join/leave/sync-participants**.
- **Other analyzer safety nets**: conditional-drop hold, IN/OUT intent
  backfills, proximity/roster reply rewriters (pure functions — easy
  unit targets later).
- **Wrapped/share card** (`/api/wrapped/*`) rendering.
- **Visual regression** (screenshots) — only overflow geometry is
  asserted today.
- **CI wiring** (GitHub Actions): the suite is CI-ready (self-provisions
  Postgres, never reuses a server, derives its ports from the checkout
  path with no machine-specific dependency) but no workflow file is
  committed. Two jobs on one runner should set `MT_E2E_APP_PORT` /
  `MT_E2E_DB_PORT` per job rather than rely on the checkout paths
  differing.

## Conventions for new specs

- Put browser flows in `e2e/web/`, API/integration in `e2e/api/`, and
  bot-behaviour scenarios in `e2e/sim/` (build on `e2e/sim/group.ts` —
  prefer a fresh `createGroup` per describe-block over mutating the
  shared fixture org).
- Reseed with `resetDb()` in `beforeAll` if the spec mutates state.
- Never import `@/lib/*` modules that touch Prisma from a spec — use the
  `db` fixture (pg) or extend `helpers/lib-tests.ts`.
- Say what the ROUTER answered and what the EXTRACTOR found, per message:
  `g.post("pete", "in", { route: "self_att", facts: selfIn() })`, or
  `engineOn({ "<body>": { route, facts } })` for the `api/` specs that POST
  through `postAnalyze`. Builders live in `e2e/helpers/stub.ts`. Never stub a
  DECISION — there is nothing left that takes one, and the engine deciding for
  itself is what these specs are for.
- New fixture rows: extend `helpers/constants.ts` + `helpers/seed.ts`;
  keep phones inside `07700 900xxx`.
