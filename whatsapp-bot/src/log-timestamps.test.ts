import { describe, expect, it } from "vitest";
import { installLogTimestamps } from "./log-timestamps.js";

function fakeConsole() {
  const out: Array<{ m: string; args: unknown[] }> = [];
  const c = {} as Record<string, (...a: unknown[]) => void>;
  for (const m of ["log", "info", "warn", "error", "debug"]) c[m] = (...args: unknown[]) => void out.push({ m, args });
  return { c: c as unknown as Console, out };
}

const AT = new Date("2026-12-08T17:12:41.123Z");

describe("installLogTimestamps", () => {
  it("prefixes every stdout and stderr line with an ISO timestamp", () => {
    const { c, out } = fakeConsole();
    installLogTimestamps(c, () => AT);
    c.log("[smart] flush");
    c.info("hello");
    c.warn("careful");
    c.error("CRITICAL: x", 42);
    c.debug("dbg");
    expect(out.map((o) => o.args)).toEqual([
      ["2026-12-08T17:12:41.123Z [smart] flush"],
      ["2026-12-08T17:12:41.123Z hello"],
      ["2026-12-08T17:12:41.123Z careful"],
      ["2026-12-08T17:12:41.123Z CRITICAL: x", 42],
      ["2026-12-08T17:12:41.123Z dbg"],
    ]);
  });

  it("keeps printf-style formats working and puts a non-string first argument after the stamp", () => {
    const { c, out } = fakeConsole();
    installLogTimestamps(c, () => AT);
    c.log("%s joined", "Sam");
    const err = new Error("boom");
    c.error(err);
    expect(out[0].args).toEqual(["2026-12-08T17:12:41.123Z %s joined", "Sam"]);
    expect(out[1].args).toEqual(["2026-12-08T17:12:41.123Z", err]);
  });

  it("installs once, however many times it is called", () => {
    const { c, out } = fakeConsole();
    installLogTimestamps(c, () => AT);
    installLogTimestamps(c, () => AT);
    c.log("x");
    expect(out[0].args).toEqual(["2026-12-08T17:12:41.123Z x"]);
  });

  it("still lets the libsignal filter see the original text when it is installed after", async () => {
    const { installLibsignalConsoleFilter } = await import("./baileys/libsignal-console.js");
    const { c, out } = fakeConsole();
    installLogTimestamps(c, () => AT);
    installLibsignalConsoleFilter(c);
    c.log("Closing session:", { secret: "root key" });
    expect(out[0].args).toEqual(["2026-12-08T17:12:41.123Z [libsignal] Closing session (details suppressed)"]);
  });
});
