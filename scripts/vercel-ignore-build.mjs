#!/usr/bin/env node
/**
 * Vercel "Ignored Build Step" entry point, wired in vercel.json as
 *   "ignoreCommand": "node scripts/vercel-ignore-build.mjs"
 *
 * Exit 0 SKIPS the build, exit 1 BUILDS. The logic lives in
 * ./vercel-ignore-build-lib.mjs (tested by
 * scripts/__tests__/vercel-ignore-build.test.ts).
 *
 * Fail safe by construction: there is no "am I the main module?" check, so
 * however this file is loaded (a symlinked path, an import) it decides. The
 * exit code starts at 1, so anything that falls through, throws, or fails to
 * load the lib (Node exits 1 on an import error) means BUILD.
 */
import { getChangedFiles, gitExec, run } from "./vercel-ignore-build-lib.mjs";

process.exitCode = 1;

try {
  process.exitCode = run(process.env, {
    getChangedFiles: () => getChangedFiles(process.env, gitExec),
  });
} catch {
  process.exitCode = 1;
}
