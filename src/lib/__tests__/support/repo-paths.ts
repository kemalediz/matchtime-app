/**
 * Repo-relative paths with forward slashes, on every OS.
 *
 * The source-scan guards compare the files they find against allow-lists
 * written as `src/lib/x.ts`. On Windows `path.relative` and `path.join`
 * give `src\lib\x.ts`, so an allow-listed file looks like an offender and a
 * forbidden one slips past an `includes` check. Normalise where the path is
 * produced, never in the allow-list.
 */
import path from "node:path";

/** `a\b\c.ts` becomes `a/b/c.ts`; a POSIX path is returned unchanged. */
export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

/** `path.relative(from, to)` with forward slashes. */
export function relPosix(from: string, to: string): string {
  return toPosix(path.relative(from, to));
}
