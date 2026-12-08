/**
 * Match.teamsChangedAt is stamped by the TeamAssignment triggers (migration
 * 20261208200000_match_teams_changed_at), against the real e2e database:
 * createMany stamps once, a swap and a remake stamp, and deleting a match
 * whose assignments cascade succeeds. The assertions run under tsx
 * (e2e/helpers/team-assignment-trigger-lib-tests.ts). Free.
 */
import { execFile } from "node:child_process";
import { TSX_CLI } from "../helpers/node-cli";
import { promisify } from "node:util";
import { test, expect, resetDb } from "../fixtures";
import { REPO_ROOT } from "../helpers/env";

const execFileAsync = promisify(execFile);

test.beforeAll(() => resetDb());

test("the team sheet's last change is stamped on the match, once per statement, and a match delete cascades cleanly", async () => {
  test.setTimeout(120_000);
  const { stdout, stderr } = await execFileAsync(process.execPath, [TSX_CLI, "e2e/helpers/team-assignment-trigger-lib-tests.ts"], { cwd: REPO_ROOT, env: process.env, timeout: 110_000 }).catch(
    (err: Error & { stdout?: string; stderr?: string }) => {
      throw new Error(`team assignment trigger lib tests failed:\n${err.stdout ?? ""}\n${err.stderr ?? ""}`);
    },
  );
  expect(stdout, stderr).toContain("OK team assignment trigger");
});
