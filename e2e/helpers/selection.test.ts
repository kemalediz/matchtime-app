/**
 * What a run will actually execute, worked out BEFORE the server is chosen.
 *
 * Playwright reads each positional argument as a regular expression and
 * matches it against the spec's path, so `web/play` selects every
 * `web/play-*.spec.ts`, `play-signup` among them, which needs the dev
 * server. Deciding the server from the argument's spelling put such a run
 * on the production server; it is decided from the resolved files now.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  allSpecFiles,
  exactSpecFilter,
  resolveBatchPaths,
  selectSpecs,
  splitPlaywrightArgs,
  unbatchedWebRefusal,
} from "./selection";
import { serverModeForRun } from "./server-mode";

const E2E_ROOT = path.join(process.cwd(), "e2e");

describe("splitPlaywrightArgs", () => {
  it("separates file filters from flags, a value flag keeping its value", () => {
    expect(splitPlaywrightArgs(["web/pay.spec.ts", "--grep", "pay", "-j", "1", "--headed", "api/"])).toEqual({
      filters: ["web/pay.spec.ts", "api/"],
      flags: ["--grep", "pay", "-j", "1", "--headed"],
    });
  });

  it("keeps a --flag=value in one piece", () => {
    expect(splitPlaywrightArgs(["--grep=pay", "web/"])).toEqual({ filters: ["web/"], flags: ["--grep=pay"] });
  });
});

describe("selectSpecs (Playwright's own matching)", () => {
  const all = ["web/pay.spec.ts", "web/play-signup.spec.ts", "web/play-manage.spec.ts", "api/cloud-webhook.spec.ts", "sim/a.spec.ts"];

  it("reads a filter as a regular expression over the path, so a prefix picks up every file it starts", () => {
    expect(selectSpecs(E2E_ROOT, all, ["web/play"])).toEqual(["web/play-signup.spec.ts", "web/play-manage.spec.ts"]);
  });

  it("matches anywhere in the path, as Playwright does ('web' also matches cloud-webhook)", () => {
    expect(selectSpecs(E2E_ROOT, all, ["web"])).toContain("api/cloud-webhook.spec.ts");
  });

  it("ignores a :line suffix and is case-insensitive", () => {
    expect(selectSpecs(E2E_ROOT, all, ["WEB/PAY.spec.ts:12"])).toEqual(["web/pay.spec.ts"]);
  });

  it("an exact filter selects exactly one file", () => {
    const f = exactSpecFilter("web/pay.spec.ts");
    expect(selectSpecs(E2E_ROOT, [...all, "web/month-pay.spec.ts", "sim/web/pay.spec.ts"], [f])).toEqual(["web/pay.spec.ts"]);
  });
});

describe("the server follows the resolved files", () => {
  const all = allSpecFiles(E2E_ROOT);
  const modeFor = (filters: string[]) => serverModeForRun({ env: {}, files: selectSpecs(E2E_ROOT, all, filters) });

  it("a partial filter that reaches a NEEDS_DEV_SERVER spec gets the dev server", () => {
    expect(modeFor(["web/play"])).toBe("dev");
    expect(modeFor(["web/pool"])).toBe("dev");
  });

  it("a web filter that reaches none of them gets the production build", () => {
    expect(modeFor(["web/rate"])).toBe("prod");
  });

  it("a filter reaching outside web/ gets the dev server", () => {
    expect(modeFor(["web"])).toBe("dev"); // the webhook specs under api/
  });
});

describe("unbatchedWebRefusal", () => {
  const all = allSpecFiles(E2E_ROOT);

  it("refuses any filtered run that resolves to more web specs than a batch holds, however it was spelled", () => {
    for (const filters of [["web"], ["web/"], ["e2e/web"], ["/web/"], ["eb/"], ["web/p"], ["."]]) {
      expect(unbatchedWebRefusal(selectSpecs(E2E_ROOT, all, filters), 8), filters.join(" ")).toMatch(/test:e2e:web/);
    }
  });

  it("lets a handful of web files through", () => {
    expect(unbatchedWebRefusal(["web/pay.spec.ts", "web/rate.spec.ts"], 8)).toBeNull();
    expect(unbatchedWebRefusal(selectSpecs(E2E_ROOT, all, ["api/"]), 8)).toBeNull();
  });
});

describe("resolveBatchPaths", () => {
  it("takes folders, single files, and a prefix filter for --batch", () => {
    expect(resolveBatchPaths(E2E_ROOT, ["web/pool-offer.spec.ts"])).toEqual(["web/pool-offer.spec.ts"]);
    expect(resolveBatchPaths(E2E_ROOT, ["web"])).toContain("web/rate.spec.ts");
    const play = resolveBatchPaths(E2E_ROOT, ["web/play"]);
    expect(play.length).toBeGreaterThan(1);
    expect(play.every((f) => f.startsWith("web/play"))).toBe(true);
  });

  it("refuses a path that selects nothing", () => {
    expect(() => resolveBatchPaths(E2E_ROOT, ["web/no-such-thing"])).toThrow(/no spec/);
  });
});
