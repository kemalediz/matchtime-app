/**
 * What a run will actually execute, worked out BEFORE the server is chosen.
 *
 * Playwright reads each positional argument as a regular expression and
 * matches it against the spec's path, so `web/play` selects every
 * `web/play-*.spec.ts`, `play-signup` among them, which needs the dev
 * server. Deciding the server from the argument's spelling put such a run
 * on the production server; it is decided from the resolved files now.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PLAYWRIGHT_VALUE_FLAGS,
  allSpecFiles,
  forwardedFlagsProblem,
  fullSuiteCommands,
  interactiveFlagsProblem,
  exactSpecFilter,
  folderFilter,
  partPlaywrightArgs,
  planFullSuite,
  resolveBatchPaths,
  resolveFilters,
  selectSpecs,
  splitPlaywrightArgs,
  unbatchedDevRefusal,
  unbatchedWebRefusal,
  withPartOutputDir,
} from "./selection";
import { needsDevServer, serverModeForRun } from "./server-mode";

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

describe("unbatchedDevRefusal: next dev grows to several GB, so a dev batch is smaller", () => {
  const all = allSpecFiles(E2E_ROOT);
  const isDev = (f: string) => f.includes("dev");
  const devs = ["web/dev1.spec.ts", "web/dev2.spec.ts", "web/dev3.spec.ts", "web/dev4.spec.ts"];

  it("refuses an unbatched run that resolves to more dev-server web specs than a dev batch holds, and says how to batch it", () => {
    const msg = unbatchedDevRefusal([...devs, "web/pay.spec.ts"], 3, isDev, ["web/dev"], ["--headed"]);
    expect(msg).toMatch(/REFUSING/);
    expect(msg).toMatch(/4 web specs that need the dev server/);
    expect(msg).toContain("npx tsx e2e/run.ts --batch web/dev -- --headed");
    expect(msg).toContain("MT_E2E_DEV_BATCH_SIZE");
  });

  it("lets a dev batch's worth through, and never counts specs that run on the production build", () => {
    expect(unbatchedDevRefusal(devs.slice(0, 3), 3, isDev)).toBeNull();
    expect(unbatchedDevRefusal(["web/a.spec.ts", "web/b.spec.ts", "web/c.spec.ts", "web/d.spec.ts"], 3, isDev)).toBeNull();
  });

  it("counts the real NEEDS_DEV_SERVER list: `web/play` reaches dev-server specs", () => {
    const play = selectSpecs(E2E_ROOT, all, ["web/play"]);
    const devCount = play.filter(needsDevServer).length;
    expect(unbatchedDevRefusal(play, devCount, needsDevServer)).toBeNull();
    if (devCount > 1) expect(unbatchedDevRefusal(play, devCount - 1, needsDevServer)).toMatch(/REFUSING/);
  });
});

describe("planFullSuite: the unscoped run, made safe", () => {
  const isolate = (f: string) => f.includes("needs-dev");
  const specs = [
    "web/b.spec.ts",
    "api/a.spec.ts",
    "sim/vets/y.spec.ts",
    "web/needs-dev.spec.ts",
    "rehearsal/r.spec.ts",
    "api/b.spec.ts",
    "sim/x.spec.ts",
    "web/a.spec.ts",
    "web/c.spec.ts",
  ];

  it("runs api/, rehearsal/ and sim/ one folder per run, then web/ in batches with the dev-server specs last", () => {
    const plan = planFullSuite(specs, 2, isolate);
    expect(plan.map((p) => [p.kind, p.label, p.files])).toEqual([
      ["folder", "api/", ["api/a.spec.ts", "api/b.spec.ts"]],
      ["folder", "rehearsal/", ["rehearsal/r.spec.ts"]],
      ["folder", "sim/", ["sim/vets/y.spec.ts", "sim/x.spec.ts"]],
      ["web-batch", "web batch 1/3", ["web/a.spec.ts", "web/b.spec.ts"]],
      ["web-batch", "web batch 2/3", ["web/c.spec.ts"]],
      ["web-batch", "web batch 3/3", ["web/needs-dev.spec.ts"]],
    ]);
  });

  it("cuts the dev-server web specs into batches of the dev batch size", () => {
    const dev = ["web/needs-dev-1.spec.ts", "web/needs-dev-2.spec.ts", "web/needs-dev-3.spec.ts"];
    const plan = planFullSuite([...specs.filter((f) => !f.includes("needs-dev")), ...dev], 3, isolate, 2);
    expect(plan.filter((p) => p.kind === "web-batch").map((p) => p.files)).toEqual([
      ["web/a.spec.ts", "web/b.spec.ts", "web/c.spec.ts"],
      ["web/needs-dev-1.spec.ts", "web/needs-dev-2.spec.ts"],
      ["web/needs-dev-3.spec.ts"],
    ]);
  });

  it("gives a folder run one folder filter and a web batch its exact files, each with the flags and --pass-with-no-tests", () => {
    const [api, , , web1] = planFullSuite(specs, 2, isolate);
    expect(partPlaywrightArgs(api, ["--grep", "pay"])).toEqual(["e2e/api/", "--grep", "pay", "--pass-with-no-tests"]);
    expect(partPlaywrightArgs(web1, [])).toEqual(["e2e/web/a\\.spec\\.ts$", "e2e/web/b\\.spec\\.ts$", "--pass-with-no-tests"]);
  });

  it("a folder filter selects that folder and nothing else", () => {
    const all = ["api/a.spec.ts", "api/cloud-webhook.spec.ts", "sim/api/z.spec.ts", "web/x.spec.ts"];
    expect(selectSpecs(E2E_ROOT, all, [folderFilter("api")])).toEqual(["api/a.spec.ts", "api/cloud-webhook.spec.ts"]);
  });

  describe("on the real suite", () => {
    const all = allSpecFiles(E2E_ROOT);
    const plan = planFullSuite(all, 8, needsDevServer, 3);

    it("runs every spec exactly once", () => {
      const run = plan.flatMap((p) => p.files);
      expect(new Set(run).size).toBe(run.length);
      expect([...run].sort()).toEqual([...all].sort());
    });

    it("never puts a web spec in a folder run, nor more than a batch of web specs on one server", () => {
      for (const p of plan) {
        if (p.kind === "folder") expect(p.files.some((f) => f.startsWith("web/")), p.label).toBe(false);
        else expect(p.files.length, p.label).toBeLessThanOrEqual(p.files.some(needsDevServer) ? 3 : 8);
      }
    });

    it("puts api/ and sim/ on next dev, web batches on the production build unless they need the stub", () => {
      for (const p of plan) {
        const mode = serverModeForRun({ env: {}, files: p.files });
        if (p.kind === "folder") expect(mode, p.label).toBe("dev");
        else expect(mode, p.label).toBe(p.files.some(needsDevServer) ? "dev" : "prod");
      }
    });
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

describe("splitPlaywrightArgs knows every Playwright 1.60 flag that takes a value", () => {
  it("-u changed keeps its value: 'changed' is not a spec filter (all 405 specs once ran on one dev server)", () => {
    expect(splitPlaywrightArgs(["-u", "changed", "web/pay.spec.ts"])).toEqual({ filters: ["web/pay.spec.ts"], flags: ["-u", "changed"] });
    expect(splitPlaywrightArgs(["--update-snapshots", "all"]).filters).toEqual([]);
  });

  it("an optional value is taken only when it is one of the flag's choices", () => {
    expect(splitPlaywrightArgs(["-u", "web/pay.spec.ts"])).toEqual({ filters: ["web/pay.spec.ts"], flags: ["-u"] });
    expect(splitPlaywrightArgs(["--debug", "cli", "web/a"]).filters).toEqual(["web/a"]);
    expect(splitPlaywrightArgs(["--debug", "web/a"]).filters).toEqual(["web/a"]);
  });

  it("--only-changed takes any ref that is not a flag", () => {
    expect(splitPlaywrightArgs(["--only-changed", "main", "web/a"])).toEqual({ filters: ["web/a"], flags: ["--only-changed", "main"] });
    expect(splitPlaywrightArgs(["--only-changed", "--headed"]).flags).toEqual(["--only-changed", "--headed"]);
  });

  it("the value flags that a filter could hide behind", () => {
    for (const f of ["--output", "--shard", "--test-list", "--test-list-invert", "--ui-host", "--ui-port", "--update-source-method", "--run-agents", "--max-failures", "--global-timeout"]) {
      expect(splitPlaywrightArgs([f, "x", "web/a"]).filters, f).toEqual(["web/a"]);
    }
  });

  it("--project is variadic, as in Playwright: it takes every word up to the next flag", () => {
    expect(splitPlaywrightArgs(["--project", "a", "b", "--headed", "web/a"])).toEqual({ filters: ["web/a"], flags: ["--project", "a", "b", "--headed"] });
  });

  it("everything after -- is a filter, as Playwright reads it", () => {
    expect(splitPlaywrightArgs(["--headed", "--", "web/a", "-weird"])).toEqual({ filters: ["web/a", "-weird"], flags: ["--headed"] });
  });

  it("the table matches the options Playwright's own CLI declares (node_modules/playwright/lib/program.js)", () => {
    const src = readFileSync(path.join(process.cwd(), "node_modules", "playwright", "lib", "program.js"), "utf8");
    const block = src.slice(src.indexOf("const testOptions = ["), src.indexOf("];", src.indexOf("const testOptions = [")));
    const declared = new Map<string, string>();
    for (const m of block.matchAll(/\["((?:-\w, )?--?[\w-]+)(?: ([<[][^\]>]+[\]>]))?"/g)) {
      const kind = !m[2] ? "none" : m[2].endsWith("...>") ? "variadic" : m[2].startsWith("<") ? "required" : "optional";
      for (const name of m[1].split(", ")) declared.set(name, kind);
    }
    expect(declared.size).toBeGreaterThan(30);
    for (const [name, kind] of declared) {
      expect(PLAYWRIGHT_VALUE_FLAGS.get(name)?.kind ?? "none", name).toBe(kind);
    }
    for (const name of PLAYWRIGHT_VALUE_FLAGS.keys()) expect(declared.has(name), name).toBe(true);
  });
});

describe("resolveFilters: a filter that selects nothing is refused", () => {
  const all = allSpecFiles(E2E_ROOT);

  it("returns the files the filters select", () => {
    expect(resolveFilters(E2E_ROOT, all, ["web/pool-offer.spec.ts"])).toEqual(["web/pool-offer.spec.ts"]);
  });

  it("names every filter that matches no spec file", () => {
    const run = () => resolveFilters(E2E_ROOT, all, ["web/pool-offer.spec.ts", "no-such-spec-zzz", "nor-this-zzz"]);
    expect(run).toThrow(/"no-such-spec-zzz", "nor-this-zzz" match no spec file/);
  });
});

describe("forwardedFlagsProblem", () => {
  it("refuses --last-failed in batch or full-suite mode (each part has its own output folder)", () => {
    expect(forwardedFlagsProblem(["--last-failed"], "batch")).toMatch(/--last-failed/);
    expect(forwardedFlagsProblem(["--headed", "--last-failed"], "full")).toMatch(/--last-failed/);
  });

  it("refuses a filter after -- in batch mode: it would add specs to every batch", () => {
    expect(forwardedFlagsProblem(["--grep", "pay", "web/other"], "batch")).toMatch(/web\/other/);
    expect(forwardedFlagsProblem(["-u", "changed"], "batch")).toBeNull();
  });

  it("lets ordinary flags through", () => {
    expect(forwardedFlagsProblem(["--grep", "pay", "--headed", "-j", "1"], "batch")).toBeNull();
    expect(forwardedFlagsProblem(["--headed"], "full")).toBeNull();
  });
});

describe("withPartOutputDir: each part its own output folder", () => {
  it("adds --output under .e2e/test-results named after the part", () => {
    expect(withPartOutputDir(["--grep", "pay"], "web batch 3/12")).toEqual(["--grep", "pay", "--output", ".e2e/test-results/web-batch-3-of-12"]);
  });

  it("puts the part's folder under the --output the caller gave, in either spelling, and drops the original", () => {
    expect(withPartOutputDir(["--output", "out", "--headed"], "api/")).toEqual(["--headed", "--output", "out/api"]);
    expect(withPartOutputDir(["--output=out/x"], "batch 1/2")).toEqual(["--output", "out/x/batch-1-of-2"]);
  });

  it("gives two parts two folders", () => {
    const a = withPartOutputDir([], "web batch 1/2");
    const b = withPartOutputDir([], "web batch 2/2");
    expect(a.at(-1)).not.toBe(b.at(-1));
  });
});

describe("resolveBatchPaths names files as they are on disk", () => {
  it("a differently-cased path resolves to the real spec name", () => {
    expect(resolveBatchPaths(E2E_ROOT, ["WEB/Pool-Offer.spec.ts"])).toEqual(["web/pool-offer.spec.ts"]);
  });
});

describe("re-review of 19083245: selection", () => {
  it("the whole-web refusal suggests a batched run of the same filter, never test:e2e:web -- <filter> (that runs all web specs)", () => {
    const msg = unbatchedWebRefusal(selectSpecs(E2E_ROOT, allSpecFiles(E2E_ROOT), ["web/p"]), 8, ["web/p"]) ?? "";
    expect(msg).toContain("npx tsx e2e/run.ts --batch web/p");
    expect(msg).not.toMatch(/test:e2e:web -- web/);
  });

  it("the whole-web refusal's batched command keeps the forwarded flags after --", () => {
    const msg = unbatchedWebRefusal(selectSpecs(E2E_ROOT, allSpecFiles(E2E_ROOT), ["web/p"]), 8, ["web/p"], ["--grep", "pay me"]) ?? "";
    expect(msg).toContain('npx tsx e2e/run.ts --batch web/p -- --grep "pay me"');
  });

  describe("interactive flags need a filter", () => {
    it("refuses --ui, --ui-host, --ui-port and --debug, in either spelling, when no spec filter is given", () => {
      for (const flags of [["--ui"], ["--ui-port", "8080"], ["--ui-port=8080"], ["--ui-host", "0.0.0.0"], ["--debug"], ["--debug=cli"]]) {
        expect(interactiveFlagsProblem(flags, []), flags.join(" ")).toMatch(/filter/);
      }
    });

    it("a bare `npm run test:e2e:ui` is told exactly how to use the script", () => {
      const msg = interactiveFlagsProblem(["--ui"], []) ?? "";
      expect(msg).toContain("npm run test:e2e:ui -- web/pay");
      expect(msg).toMatch(/test:e2e:ui needs a spec filter/);
    });

    it("lets them through with a filter, and leaves other flags alone", () => {
      expect(interactiveFlagsProblem(["--ui"], ["web/pay.spec.ts"])).toBeNull();
      expect(interactiveFlagsProblem(["--headed", "--list"], [])).toBeNull();
    });

    it("refuses them in batch and full-suite mode, where each part would open its own interactive session", () => {
      expect(forwardedFlagsProblem(["--ui"], "batch")).toMatch(/--ui/);
      expect(forwardedFlagsProblem(["--debug"], "full")).toMatch(/--debug/);
      expect(forwardedFlagsProblem(["--ui-port=1"], "batch")).toMatch(/--ui-port/);
    });
  });

  describe("full-suite rerun and resume commands keep the forwarded flags", () => {
    const parts = planFullSuite(["api/a.spec.ts", "sim/b.spec.ts", "web/a.spec.ts", "web/b.spec.ts"], 1, () => false);

    it("re-runs a folder or a web batch with the flags", () => {
      const cmds = fullSuiteCommands(parts, ["--grep", "pay me"], 3);
      expect(cmds[0].rerun).toBe('npm run test:e2e -- e2e/api/ --grep "pay me"');
      expect(cmds[3].rerun).toBe('npm run test:e2e:web -- --dev-size 3 --start 2 --end 2 -- --grep "pay me"');
    });

    it("resumes from a folder with that folder, the later ones and the web batches; from a web batch with --start", () => {
      const cmds = fullSuiteCommands(parts, ["--headed"], 3);
      expect(cmds[0].resume).toBe(
        "npm run test:e2e -- e2e/api/ --headed, npm run test:e2e -- e2e/sim/ --headed, npm run test:e2e:web -- --dev-size 3 -- --headed",
      );
      expect(cmds[2].resume).toBe("npm run test:e2e:web -- --dev-size 3 --start 1 -- --headed");
    });

    it("prints no trailing -- when there are no flags", () => {
      const cmds = fullSuiteCommands(parts, [], 3);
      expect(cmds[3].rerun).toBe("npm run test:e2e:web -- --dev-size 3 --start 2 --end 2");
      expect(cmds[1].resume).toBe("npm run test:e2e -- e2e/sim/, npm run test:e2e:web -- --dev-size 3");
    });

    it("names the run's dev-server batch size in every web command, whatever the shell's MT_E2E_DEV_BATCH_SIZE", () => {
      const cmds = fullSuiteCommands(parts, [], 2);
      expect(cmds[3].rerun).toBe("npm run test:e2e:web -- --dev-size 2 --start 2 --end 2");
      expect(cmds[2].resume).toBe("npm run test:e2e:web -- --dev-size 2 --start 1");
    });
  });
});
