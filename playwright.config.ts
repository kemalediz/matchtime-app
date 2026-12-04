/**
 * Playwright config for the MatchTime e2e suite.
 *
 * DO NOT run `npx playwright test` directly — use `npm run test:e2e`,
 * which provisions the ISOLATED embedded Postgres first (e2e/run.ts).
 * This config refuses to start unless that orchestrator's env is
 * present and the DB URL is a local loopback address.
 */
import { defineConfig, devices } from "@playwright/test";
import { E2E, E2E_BASE_URL, assertSafeTestDbUrl, buildTestEnv, rehearsalServerEnv } from "./e2e/helpers/env";
import { binPath } from "./e2e/helpers/node-cli";
import { explicitServerMode, serverEnvFor, webServerCommand } from "./e2e/helpers/server-mode";

if (process.env.MT_E2E !== "1") {
  throw new Error(
    "Run the e2e suite via `npm run test:e2e` (it provisions the isolated " +
      "test database). Direct `playwright test` runs are blocked so the " +
      "suite can never accidentally point at a real database.",
  );
}

const testEnv = buildTestEnv();
assertSafeTestDbUrl(testEnv.DATABASE_URL);
// run.ts resolves the mode for each run or batch (serverModeForRun) and
// always passes it in MT_E2E_SERVER; dev is what an unset value has always meant.
const serverMode = explicitServerMode() ?? "dev";

// Make the SAME safe env visible to the Playwright worker processes —
// fixtures import src/lib/magic-link (needs AUTH_SECRET) and helpers
// connect to the test DB (MT_E2E_DATABASE_URL).
for (const [k, v] of Object.entries(testEnv)) process.env[k] = v;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /(api|web|sim|rehearsal)\/.*\.spec\.ts/,
  // Deterministic, state-sharing-safe: one worker, files in order.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: ".e2e/test-results",
  use: {
    baseURL: E2E_BASE_URL,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    // Web specs: the PRODUCTION build (`next start` on the build run.ts made
    // in .e2e/next). api/, sim/ and the web specs on NEEDS_DEV_SERVER:
    // `next dev`. See e2e/helpers/server-mode.ts for why.
    command: webServerCommand(serverMode, E2E.APP_PORT, { node: process.execPath, nextBin: binPath("next") }),
    url: `${E2E_BASE_URL}/login`,
    // NEVER adopt a server this run did not start. `reuseExistingServer:
    // !CI` used to hand the suite whatever was on the port — including
    // another checkout's dev server, pointed at another database and
    // possibly running live-LLM with no `MT_TEST_LLM_STUB_FILE`, which
    // serves this run's stubbed requests as noise and reports plausible,
    // wrong numbers without erroring. run.ts's preflight refuses first;
    // this is the second lock on the same door.
    reuseExistingServer: false,
    timeout: 180_000,
    // The club rehearsal's clock (e2e/rehearsal/clock-shim.cjs), for the
    // server only and only when a rehearsal was asked for.
    // The same overlay the production build was made with (run.ts), so
    // what the build inlined and what the server reads at runtime agree.
    env: { ...testEnv, ...rehearsalServerEnv(), ...serverEnvFor(serverMode) },
  },
});
