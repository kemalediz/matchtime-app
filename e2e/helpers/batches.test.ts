/**
 * Batched e2e runs (owner's decision, 4 Dec 2026): web specs run a few
 * files at a time, a fresh server per batch, and a batch stops when the
 * machine's free memory drops under 8 GB.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BATCH_SIZE,
  listSpecFiles,
  MIN_FREE_GB_ENV,
  batchPlaywrightArgs,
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
    expect(parseBatchArgs(["web", "--size", "4", "--start", "3", "--end", "5", "--", "--grep", "pay"])).toEqual({
      dirs: ["web"],
      size: 4,
      start: 3,
      end: 5,
      passthrough: ["--grep", "pay"],
    });
  });

  it("defaults to the default size, from the first batch to the last", () => {
    expect(parseBatchArgs(["web/"])).toEqual({ dirs: ["web"], size: DEFAULT_BATCH_SIZE, start: 1, end: null, passthrough: [] });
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
  it("is 8 GB unless the run says otherwise", () => {
    expect(minFreeBytes({})).toBe(8 * GB);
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
