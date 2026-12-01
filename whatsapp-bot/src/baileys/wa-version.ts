/**
 * The WhatsApp Web version the Baileys socket announces.
 *
 * Without a `version` option Baileys announces the version it was built
 * with (2.3000.1043857760 in rc14). From 00:20 UTC on 1 Dec 2026 every
 * connect closed with status 405 while web.whatsapp.com served
 * 2.3000.1056616254, so we announce the current version instead.
 *
 * Order: a valid `WA_WEB_VERSION` override (no fetch), else the version
 * web.whatsapp.com serves now (Baileys' `fetchLatestWaWebVersion`, with a
 * short timeout), else Baileys' bundled default with a warning. Exactly
 * one log line names the version and where it came from.
 *
 * Pure apart from the injected deps, so it is tested without a network.
 */

export type WaVersion = [number, number, number];

export type WaVersionSource = "env" | "fetched" | "default";

export interface ResolveWaVersionDeps {
  /** The raw `WA_WEB_VERSION` value, if any. */
  env: string | undefined;
  /** Baileys' `fetchLatestWaWebVersion`. It never throws in rc14, but we guard anyway. */
  fetchLatest(opts: { signal: AbortSignal }): Promise<{
    version: readonly number[];
    isLatest: boolean;
    error?: unknown;
  }>;
  /** Baileys' bundled default (`DEFAULT_CONNECTION_CONFIG.version`). */
  defaultVersion: readonly number[];
  timeoutMs?: number;
  log?(line: string): void;
  warn?(line: string): void;
}

export const DEFAULT_WA_VERSION_TIMEOUT_MS = 5_000;

function asTriple(v: readonly unknown[]): WaVersion | null {
  if (v.length !== 3) return null;
  if (!v.every((n) => typeof n === "number" && Number.isInteger(n) && n > 0)) return null;
  return [v[0], v[1], v[2]] as WaVersion;
}

/** A dotted triple of positive integers, e.g. "2.3000.1056616254", else null. */
export function parseWaVersion(s: string | undefined): WaVersion | null {
  const t = s?.trim();
  if (!t || !/^\d+\.\d+\.\d+$/.test(t)) return null;
  return asTriple(t.split(".").map(Number));
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

export async function resolveWaVersion(
  deps: ResolveWaVersionDeps,
): Promise<{ version: WaVersion; source: WaVersionSource }> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const warn = deps.warn ?? ((l: string) => console.warn(l));
  const done = (version: WaVersion, source: WaVersionSource, why: string) => {
    log(`[baileys] announcing WhatsApp Web version ${version.join(".")} (${why})`);
    return { version, source };
  };

  if (deps.env !== undefined && deps.env.trim() !== "") {
    const override = parseWaVersion(deps.env);
    if (override) return done(override, "env", "from WA_WEB_VERSION");
    warn(`[baileys] WA_WEB_VERSION "${deps.env}" is not a version like 2.3000.1056616254; ignoring it`);
  }

  const timeoutMs = deps.timeoutMs ?? DEFAULT_WA_VERSION_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve("timeout");
    }, timeoutMs);
  });

  let failure: string;
  try {
    const r = await Promise.race([deps.fetchLatest({ signal: controller.signal }), timeout]);
    if (r === "timeout") {
      failure = `timed out after ${timeoutMs}ms`;
    } else if (!r.isLatest || r.error) {
      failure = r.error ? errorText(r.error) : "web.whatsapp.com did not report a version";
    } else {
      const fetched = asTriple(r.version);
      if (fetched) return done(fetched, "fetched", "served by web.whatsapp.com");
      failure = `unusable version ${JSON.stringify(r.version)}`;
    }
  } catch (err) {
    failure = errorText(err);
  } finally {
    clearTimeout(timer);
  }

  warn(`[baileys] could not read the current WhatsApp Web version (${failure}); using the Baileys default`);
  const fallback = asTriple(deps.defaultVersion) ?? ([...deps.defaultVersion] as WaVersion);
  return done(fallback, "default", "Baileys default");
}

/** A 405 close: WhatsApp refusing the announced version. Look it up again before the next connect. */
export function shouldReresolveOnClose(status: number | undefined): boolean {
  return status === 405;
}
