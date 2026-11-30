/**
 * The command line scripts of the tools the harness starts (tsx, prisma,
 * playwright), so they can be run with THIS Node rather than through npx.
 *
 * On Windows `npx` is `npx.cmd`, which Node's spawn/execFile cannot start
 * without a shell (`spawn npx ENOENT`), and a shell would split paths that
 * contain spaces. Running the tool's own JS entry with `process.execPath`
 * works the same on macOS, Linux and Windows:
 *
 *   spawn(process.execPath, [TSX_CLI, "e2e/helpers/seed-cli.ts"], ...)
 *
 * is what `npx tsx e2e/helpers/seed-cli.ts` ran. Packages are resolved from
 * the repo root (the harness always runs there; helpers/env.ts enforces it).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const requireFromRepo = createRequire(path.join(process.cwd(), "package.json"));

/** Absolute path of a package's command line script, from its package.json `bin`. */
export function binPath(pkg: string, bin: string = pkg.split("/").pop() as string): string {
  const pkgJson = requireFromRepo.resolve(`${pkg}/package.json`);
  const meta = JSON.parse(readFileSync(pkgJson, "utf8")) as { bin?: string | Record<string, string> };
  const rel = typeof meta.bin === "string" ? meta.bin : meta.bin?.[bin];
  if (!rel) throw new Error(`e2e: package ${pkg} has no "${bin}" command line script in its package.json`);
  return path.join(path.dirname(pkgJson), rel);
}

export const TSX_CLI = binPath("tsx");
export const PRISMA_CLI = binPath("prisma");
export const PLAYWRIGHT_CLI = binPath("@playwright/test", "playwright");

const CLIS: Record<string, string> = { tsx: TSX_CLI, prisma: PRISMA_CLI, playwright: PLAYWRIGHT_CLI };

/** `npx <tool> ...args` as a [command, argv] pair that needs no shell. */
export function nodeTool(tool: string, args: string[]): { cmd: string; args: string[] } {
  const cli = CLIS[tool];
  if (!cli) throw new Error(`e2e: no command line script known for "${tool}"`);
  return { cmd: process.execPath, args: [cli, ...args] };
}
