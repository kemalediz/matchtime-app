/**
 * A guest who is in takes a dropped player's team slot, against the real
 * database (review of 8238395b, item 1). The assertions run under tsx
 * (e2e/helpers/guest-slot-fill-lib-tests.ts) on the e2e database. Free.
 */
import { execFile } from "node:child_process";
import { TSX_CLI } from "../helpers/node-cli";
import { promisify } from "node:util";
import { test, expect, resetDb } from "../fixtures";
import { REPO_ROOT } from "../helpers/env";

const execFileAsync = promisify(execFile);

test.beforeAll(() => resetDb());

test("a guest placed after the teams takes the dropped player's slot; the next is on no team", async () => {
  test.setTimeout(120_000);
  const { stdout, stderr } = await execFileAsync(process.execPath, [TSX_CLI, "e2e/helpers/guest-slot-fill-lib-tests.ts"], { cwd: REPO_ROOT, env: process.env, timeout: 110_000 }).catch(
    (err: Error & { stdout?: string; stderr?: string }) => {
      throw new Error(`guest slot fill lib tests failed:\n${err.stdout ?? ""}\n${err.stderr ?? ""}`);
    },
  );
  expect(stdout, stderr).toContain("OK guest slot fill");
});
