import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  parseWaVersion,
  resolveWaVersion,
  shouldReresolveOnClose,
  type ResolveWaVersionDeps,
  type WaVersion,
} from "./wa-version.js";

// The WhatsApp Web version the Baileys socket announces. On 1 Dec 2026
// WhatsApp started refusing Baileys' bundled default with a 405 on every
// connect; the fix is to announce the version web.whatsapp.com serves now.

const DEFAULT: WaVersion = [2, 3000, 1043857760];
const LATEST: WaVersion = [2, 3000, 1056616254];

function deps(over: Partial<ResolveWaVersionDeps> = {}): ResolveWaVersionDeps & {
  log: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
} {
  const log = vi.fn();
  const warn = vi.fn();
  return {
    env: undefined,
    fetchLatest: async () => ({ version: [...LATEST], isLatest: true }),
    defaultVersion: DEFAULT,
    timeoutMs: 50,
    log,
    warn,
    ...over,
  } as ResolveWaVersionDeps & { log: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };
}

describe("parseWaVersion", () => {
  it("reads a dotted triple of positive integers", () => {
    expect(parseWaVersion("2.3000.1056616254")).toEqual([2, 3000, 1056616254]);
    expect(parseWaVersion(" 2.3000.1056616254 ")).toEqual([2, 3000, 1056616254]);
  });

  it("refuses anything else", () => {
    for (const bad of [undefined, "", "  ", "2.3000", "2.3000.x", "2.3000.0", "-2.3000.1", "2.3000.1.4", "2,3000,1"]) {
      expect(parseWaVersion(bad)).toBeNull();
    }
  });
});

describe("resolveWaVersion", () => {
  it("a valid WA_WEB_VERSION override wins and the fetch is not made", async () => {
    const fetchLatest = vi.fn();
    const d = deps({ env: "2.3000.1050000000", fetchLatest });
    const r = await resolveWaVersion(d);
    expect(r).toEqual({ version: [2, 3000, 1050000000], source: "env" });
    expect(fetchLatest).not.toHaveBeenCalled();
    expect(d.log).toHaveBeenCalledTimes(1);
    expect(d.log.mock.calls[0][0]).toMatch(/2\.3000\.1050000000.*WA_WEB_VERSION/);
  });

  it("an invalid override is warned about and ignored", async () => {
    const d = deps({ env: "latest" });
    const r = await resolveWaVersion(d);
    expect(r).toEqual({ version: LATEST, source: "fetched" });
    expect(d.warn.mock.calls.some((c) => /WA_WEB_VERSION/.test(c[0]))).toBe(true);
  });

  it("uses the version web.whatsapp.com serves when the fetch succeeds", async () => {
    const d = deps();
    const r = await resolveWaVersion(d);
    expect(r).toEqual({ version: LATEST, source: "fetched" });
    expect(d.log).toHaveBeenCalledTimes(1);
    expect(d.log.mock.calls[0][0]).toMatch(/2\.3000\.1056616254.*web\.whatsapp\.com/);
    expect(d.warn).not.toHaveBeenCalled();
  });

  it("passes an abort signal to the fetch", async () => {
    let seen: AbortSignal | undefined;
    await resolveWaVersion(
      deps({
        fetchLatest: async (opts) => {
          seen = opts.signal;
          return { version: [...LATEST], isLatest: true };
        },
      }),
    );
    expect(seen).toBeInstanceOf(AbortSignal);
  });

  it("falls back to the bundled default when the fetch throws", async () => {
    const d = deps({ fetchLatest: async () => Promise.reject(new Error("ENOTFOUND")) });
    const r = await resolveWaVersion(d);
    expect(r).toEqual({ version: DEFAULT, source: "default" });
    expect(d.warn).toHaveBeenCalled();
    expect(d.log.mock.calls[0][0]).toMatch(/2\.3000\.1043857760.*default/);
  });

  it("falls back when Baileys reports an error (it returns its bundled version with isLatest false)", async () => {
    const d = deps({
      fetchLatest: async () => ({ version: [2, 3000, 999], isLatest: false, error: { message: "no client_revision" } }),
    });
    expect(await resolveWaVersion(d)).toEqual({ version: DEFAULT, source: "default" });
    expect(d.warn).toHaveBeenCalled();
  });

  it("falls back when the fetched version is not three positive integers", async () => {
    for (const version of [[2, 3000], [2, 3000, 0], [2, 3000, Number.NaN], [2, 3000, 1.5], [2, 3000, 1, 1]]) {
      const d = deps({ fetchLatest: async () => ({ version, isLatest: true }) });
      expect(await resolveWaVersion(d)).toEqual({ version: DEFAULT, source: "default" });
    }
  });

  it("falls back when the fetch hangs past the timeout, and aborts it", async () => {
    let aborted = false;
    const d = deps({
      timeoutMs: 20,
      fetchLatest: (opts) =>
        new Promise((_resolve, reject) => {
          opts.signal.addEventListener("abort", () => {
            aborted = true;
            // Simulate a fetch that ignores the abort and never settles.
          });
          void reject; // never settles on its own
        }),
    });
    const r = await resolveWaVersion(d);
    expect(r).toEqual({ version: DEFAULT, source: "default" });
    expect(aborted).toBe(true);
    expect(d.warn.mock.calls.some((c) => /timed out/i.test(c[0]))).toBe(true);
  });

  it("returns a fresh copy, never the caller's default array", async () => {
    const d = deps({ fetchLatest: async () => Promise.reject(new Error("x")) });
    const r = await resolveWaVersion(d);
    expect(r.version).not.toBe(DEFAULT);
  });
});

describe("shouldReresolveOnClose", () => {
  it("re-resolves only on 405 (WhatsApp refusing the announced version)", () => {
    expect(shouldReresolveOnClose(405)).toBe(true);
    for (const s of [undefined, 401, 408, 428, 440, 500, 503, 515]) {
      expect(shouldReresolveOnClose(s)).toBe(false);
    }
  });
});

describe("Baileys driver wiring for the WhatsApp Web version", () => {
  const code = readFileSync(fileURLToPath(new URL("../drivers/baileys.ts", import.meta.url)), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  it("passes a resolved version to makeWASocket", () => {
    expect(code).toMatch(/makeWASocket\(\{[\s\S]{0,300}\bversion\b/);
  });

  it("resolves the version inside the socket factory, before the socket is built", () => {
    const factory = code.indexOf("makeSocket: async () =>");
    const resolveAt = code.search(/resolveWaVersion\(/);
    const build = code.search(/makeWASocket\(\{/);
    expect(factory).toBeGreaterThan(-1);
    expect(resolveAt).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(resolveAt);
  });

  it("re-resolves when a connect closes with 405", () => {
    expect(code).toMatch(/shouldReresolveOnClose\(status\)/);
  });

  it("never uses fetchLatestBaileysVersion (it returns the stale bundled version)", () => {
    expect(code).not.toMatch(/fetchLatestBaileysVersion/);
  });
});
