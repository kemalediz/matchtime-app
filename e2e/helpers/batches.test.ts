/**
 * Batched e2e runs (owner's decision, 4 Dec 2026): web specs run a few
 * files at a time, a fresh server per batch, and a batch stops when the
 * machine's free memory drops under 8 GB.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_DEV_BATCH_SIZE,
  DEV_BATCH_SIZE_ENV,
  devBatchSize,
  listSpecFiles,
  MIN_FREE_GB_ENV,
  batchPlaywrightArgs,
  batchRunCommand,
  shellWord,
  MemoryFloorWatch,
  waitForMemoryFloor,
  formatRunSummary,
  memoryVerdict,
  minFreeBytes,
  parseBatchArgs,
  planBatches,
} from "./batches";

const GB = 1024 ** 3;

describe("planBatches", () => {
  it("keeps each folder's files together, in order, in chunks of the batch size", () => {
    const files = ["web/c.spec.ts", "web/a.spec.ts", "web/b.spec.ts", "api/z.spec.ts", "web/d.spec.ts"];
    expect(planBatches(files, 2)).toEqual([
      ["api/z.spec.ts"],
      ["web/a.spec.ts", "web/b.spec.ts"],
      ["web/c.spec.ts", "web/d.spec.ts"],
    ]);
  });

  it("never mixes two folders in one batch", () => {
    const plan = planBatches(["sim/vets/a.spec.ts", "sim/b.spec.ts", "sim/vets/c.spec.ts"], 10);
    expect(plan).toEqual([["sim/b.spec.ts"], ["sim/vets/a.spec.ts", "sim/vets/c.spec.ts"]]);
  });

  it("puts isolated files in their own batch after the folder's others, never beside them", () => {
    const files = ["web/a.spec.ts", "web/dev1.spec.ts", "web/b.spec.ts", "web/dev2.spec.ts", "web/c.spec.ts"];
    const isolate = (f: string) => f.includes("dev");
    expect(planBatches(files, 2, isolate)).toEqual([
      ["web/a.spec.ts", "web/b.spec.ts"],
      ["web/c.spec.ts"],
      ["web/dev1.spec.ts", "web/dev2.spec.ts"],
    ]);
  });

  it("cuts the isolated (dev-server) files into their own, smaller batch size", () => {
    const files = ["web/a.spec.ts", "web/b.spec.ts", "web/c.spec.ts", "web/dev1.spec.ts", "web/dev2.spec.ts", "web/dev3.spec.ts"];
    const isolate = (f: string) => f.includes("dev");
    expect(planBatches(files, 3, isolate, 2)).toEqual([
      ["web/a.spec.ts", "web/b.spec.ts", "web/c.spec.ts"],
      ["web/dev1.spec.ts", "web/dev2.spec.ts"],
      ["web/dev3.spec.ts"],
    ]);
  });

  it("refuses an isolated batch size that is not a positive whole number", () => {
    expect(() => planBatches(["web/a.spec.ts"], 2, () => true, 0)).toThrow(/dev/);
  });

  it("refuses a batch size that is not a positive whole number", () => {
    expect(() => planBatches(["web/a.spec.ts"], 0)).toThrow();
    expect(() => planBatches(["web/a.spec.ts"], 1.5)).toThrow();
  });
});

describe("listSpecFiles", () => {
  const e2e = path.join(process.cwd(), "e2e");
  it("takes a single spec file as well as a folder", () => {
    expect(listSpecFiles(e2e, ["web/pool-offer.spec.ts"])).toEqual(["web/pool-offer.spec.ts"]);
    expect(listSpecFiles(e2e, ["web"])).toContain("web/pool-offer.spec.ts");
  });
});

describe("parseBatchArgs", () => {
  it("reads paths, size and a resume point; Playwright flags go after -- and reach every batch", () => {
    expect(parseBatchArgs(["web", "--size", "4", "--start", "3", "--end", "5", "--", "--grep", "pay"], {})).toEqual({
      dirs: ["web"],
      size: 4,
      devSize: DEFAULT_DEV_BATCH_SIZE,
      start: 3,
      end: 5,
      passthrough: ["--grep", "pay"],
    });
  });

  it("defaults to the default size, from the first batch to the last", () => {
    expect(parseBatchArgs(["web/"], {})).toEqual({
      dirs: ["web"],
      size: DEFAULT_BATCH_SIZE,
      devSize: DEFAULT_DEV_BATCH_SIZE,
      start: 1,
      end: null,
      passthrough: [],
    });
  });

  it("takes the dev-server batch size from --dev-size, else the env, else the default of 3", () => {
    expect(DEFAULT_DEV_BATCH_SIZE).toBe(3);
    expect(DEFAULT_DEV_BATCH_SIZE).toBeLessThan(DEFAULT_BATCH_SIZE);
    expect(parseBatchArgs(["web"], { [DEV_BATCH_SIZE_ENV]: "2" }).devSize).toBe(2);
    expect(parseBatchArgs(["web", "--dev-size", "1"], { [DEV_BATCH_SIZE_ENV]: "2" }).devSize).toBe(1);
    expect(() => parseBatchArgs(["web", "--dev-size", "0"], {})).toThrow(/--dev-size/);
  });

  it("refuses an end before the start", () => {
    expect(() => parseBatchArgs(["web", "--start", "4", "--end", "2"])).toThrow(/--end/);
  });

  it("strips an e2e/ prefix so both spellings name the same folder", () => {
    expect(parseBatchArgs(["e2e/web", "api"]).dirs).toEqual(["web", "api"]);
  });

  it("needs at least one folder", () => {
    expect(() => parseBatchArgs([])).toThrow(/folder/);
    expect(() => parseBatchArgs(["--size", "3"])).toThrow(/folder/);
  });

  it("never lets a flag swallow the folder after it: a Playwright flag before -- is refused", () => {
    expect(() => parseBatchArgs(["--headed", "web"])).toThrow(/after --/);
    expect(() => parseBatchArgs(["web", "--grep", "pay"])).toThrow(/after --/);
    // After --, everything is Playwright's, folder-looking words included.
    expect(parseBatchArgs(["web", "--", "--headed", "api"]).passthrough).toEqual(["--headed", "api"]);
  });
});

describe("batchPlaywrightArgs", () => {
  it("names each file exactly, forwards the flags, and passes a batch the --grep leaves empty", () => {
    expect(batchPlaywrightArgs(["web/pay.spec.ts"], ["--grep", "nothing-here"])).toEqual([
      "e2e/web/pay\\.spec\\.ts$",
      "--grep",
      "nothing-here",
      "--pass-with-no-tests",
    ]);
  });

  it("does not add --pass-with-no-tests twice", () => {
    const args = batchPlaywrightArgs(["web/a.spec.ts"], ["--pass-with-no-tests"]);
    expect(args.filter((a) => a === "--pass-with-no-tests")).toHaveLength(1);
  });
});

describe("the memory floor", () => {
  it("is 6 GB unless the run says otherwise (CS2 runs on Hyper-V Dynamic Memory)", () => {
    expect(minFreeBytes({})).toBe(6 * GB);
    expect(minFreeBytes({ [MIN_FREE_GB_ENV]: "6" })).toBe(6 * GB);
  });

  it("refuses a floor that is not a number", () => {
    expect(() => minFreeBytes({ [MIN_FREE_GB_ENV]: "lots" })).toThrow(MIN_FREE_GB_ENV);
  });

  it("passes above the floor and stops under it, saying how much was free and what the floor is", () => {
    expect(memoryVerdict(9 * GB, 8 * GB)).toEqual({ ok: true });
    const v = memoryVerdict(7.5 * GB, 8 * GB);
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.message).toContain("7.5 GB");
      expect(v.message).toContain("8.0 GB");
    }
  });
});

describe("devBatchSize: the dev-server batch size", () => {
  it("is 3 unless MT_E2E_DEV_BATCH_SIZE says otherwise", () => {
    expect(DEV_BATCH_SIZE_ENV).toBe("MT_E2E_DEV_BATCH_SIZE");
    expect(devBatchSize({})).toBe(3);
    expect(devBatchSize({ [DEV_BATCH_SIZE_ENV]: "" })).toBe(3);
    expect(devBatchSize({ [DEV_BATCH_SIZE_ENV]: "5" })).toBe(5);
  });

  it("refuses a value that is not a positive whole number, naming the variable", () => {
    for (const bad of ["0", "-1", "2.5", "lots"]) expect(() => devBatchSize({ [DEV_BATCH_SIZE_ENV]: bad })).toThrow(DEV_BATCH_SIZE_ENV);
  });
});

describe("formatRunSummary", () => {
  it("lists every part, the stopped and not-run ones too, with the counts and the resume hint", () => {
    const text = formatRunSummary(
      "batches",
      [
        { label: "batch 1/4", status: "passed" },
        { label: "batch 2/4", status: "failed", code: 1 },
        { label: "batch 3/4", status: "stopped", detail: "free memory under the floor" },
        { label: "batch 4/4", status: "not run" },
      ],
      "resume with --start 3",
    );
    expect(text).toContain("batch 1/4");
    expect(text).toMatch(/FAILED \(exit 1\)\s+batch 2\/4/);
    expect(text).toMatch(/STOPPED\s+batch 3\/4.*free memory under the floor/);
    expect(text).toMatch(/not run\s+batch 4\/4/);
    expect(text).toMatch(/1\/4 passed/);
    expect(text).toMatch(/1 failed/);
    expect(text).toMatch(/1 stopped/);
    expect(text).toMatch(/1 not run/);
    expect(text).toContain("resume with --start 3");
  });

  it("an errored part says so", () => {
    expect(formatRunSummary("full suite", [{ label: "api/", status: "errored", detail: "port taken" }])).toMatch(/ERRORED\s+api\/.*port taken/);
  });

  it("all passed reads as such, with no hint", () => {
    expect(formatRunSummary("batches", [{ label: "batch 1/1", status: "passed" }])).toMatch(/1\/1 passed\.$/m);
  });
});

describe("batchRunCommand: a resume hint is a whole command", () => {
  const args = { dirs: ["web/play", "api"], size: 4, start: 1, end: null, passthrough: ["--grep", "pay me"] };
  it("carries a dev-server batch size that is not the default, so the batch numbers match", () => {
    expect(batchRunCommand({ ...args, devSize: 2, passthrough: [] }, 5)).toBe(
      "npx tsx e2e/run.ts --batch web/play api --size 4 --dev-size 2 --start 5",
    );
    expect(batchRunCommand({ ...args, devSize: DEFAULT_DEV_BATCH_SIZE, passthrough: [] }, 5)).toBe(
      "npx tsx e2e/run.ts --batch web/play api --size 4 --start 5",
    );
  });

  it("names the folders, the size, the range and the forwarded flags", () => {
    expect(batchRunCommand(args, 3, 3)).toBe('npx tsx e2e/run.ts --batch web/play api --size 4 --start 3 --end 3 -- --grep "pay me"');
    expect(batchRunCommand({ ...args, passthrough: [] }, 5)).toBe("npx tsx e2e/run.ts --batch web/play api --size 4 --start 5");
  });
});

describe("the memory floor under Hyper-V Dynamic Memory", () => {
  it("a reading under the floor waits; one back over it clears the wait", () => {
    const w = new MemoryFloorWatch(6 * GB, 30_000);
    expect(w.observe(7 * GB, 0).state).toBe("ok");
    expect(w.observe(5 * GB, 2_000).state).toBe("waiting");
    expect(w.observe(6.5 * GB, 4_000).state).toBe("ok");
    expect(w.observe(5 * GB, 40_000).state).toBe("waiting"); // the grace starts again
  });

  it("stops once free memory stayed under the floor for the whole grace, listing what it saw", () => {
    const w = new MemoryFloorWatch(6 * GB, 30_000);
    w.observe(5 * GB, 0);
    w.observe(5.5 * GB, 15_000);
    const v = w.observe(5.2 * GB, 30_000);
    expect(v.state).toBe("stop");
    if (v.state === "stop") {
      expect(v.message).toContain("6.0 GB");
      expect(v.message).toMatch(/5\.0 GB.*5\.5 GB.*5\.2 GB/);
      expect(v.message).toMatch(/30 s/);
      expect(v.message).toMatch(/Dynamic Memory/);
    }
  });

  it("waitForMemoryFloor returns at once when free memory is over the floor", async () => {
    const r = await waitForMemoryFloor({ floor: 6 * GB, readFree: () => 9 * GB, sleep: async () => {}, now: () => 0 });
    expect(r).toEqual({ ok: true, waitedMs: 0, readings: [9 * GB] });
  });

  it("waitForMemoryFloor re-samples while Hyper-V adds memory, and passes once it is back over", async () => {
    let t = 0;
    const seq = [5 * GB, 5.5 * GB, 7 * GB];
    const r = await waitForMemoryFloor({
      floor: 6 * GB,
      readFree: () => seq.shift() ?? 7 * GB,
      sleep: async (ms) => {
        t += ms;
      },
      now: () => t,
      stepMs: 3_000,
    });
    expect(r).toEqual({ ok: true, waitedMs: 6_000, readings: [5 * GB, 5.5 * GB, 7 * GB] });
  });

  it("waitForMemoryFloor gives up after about 30 s and says what it saw", async () => {
    let t = 0;
    const r = await waitForMemoryFloor({
      floor: 6 * GB,
      readFree: () => 5 * GB,
      sleep: async (ms) => {
        t += ms;
      },
      now: () => t,
      stepMs: 3_000,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/5\.0 GB/);
    expect(t).toBeGreaterThanOrEqual(30_000);
    expect(t).toBeLessThan(40_000);
  });
});

describe("shellWord", () => {
  it("leaves plain words alone and quotes the rest, escaping what a shell would expand", () => {
    expect(shellWord("web/play")).toBe("web/play");
    expect(shellWord("pay me")).toBe('"pay me"');
    expect(shellWord('a"b$c')).toBe('"a\\"b\\$c"');
  });
});
