/**
 * embedded-postgres registers an exit hook that calls stop() on every
 * instance it ever created; on Windows stop() is `taskkill /pid <pid> /f /t`
 * on whatever pid the instance's `process` still holds. A part that ended
 * with that field set left a stale pid for the hook to tree-kill at exit,
 * which can hit a foreign process tree once Windows reuses the pid. The
 * harness takes the child handle out of the library the moment start()
 * returns, and stops the postmaster itself (pg_ctl when confirmed, then the
 * handle), never through pg.stop().
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { describe, expect, it, vi } from "vitest";
import { stopOwnPostmaster, takePostmasterHandle } from "./pg-handle";

type FakeChild = {
  pid: number;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  on: ReturnType<typeof vi.fn>;
  once: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
};

const fakeChild = (alive = true): FakeChild => {
  const c: FakeChild = {
    pid: 999_999,
    exitCode: alive ? null : 0,
    signalCode: null,
    on: vi.fn(),
    once: vi.fn((ev: string, cb: () => void) => {
      if (ev === "exit" && c.exitCode !== null) cb();
    }),
    kill: vi.fn(() => {
      c.exitCode = 1;
      for (const call of c.once.mock.calls) if (call[0] === "exit") (call[1] as () => void)();
      return true;
    }),
  };
  return c;
};

describe("takePostmasterHandle: the library's exit hook can never taskkill a stale pid", () => {
  it("leaves the instance with no process, so the hook's stop() returns without touching any pid", async () => {
    const pg = new EmbeddedPostgres({ databaseDir: "unused-never-started", port: 1, persistent: true });
    const child = fakeChild();
    (pg as unknown as { process?: unknown }).process = child;

    expect(takePostmasterHandle(pg)).toBe(child);
    expect((pg as unknown as { process?: unknown }).process).toBeUndefined();

    // What the exit hook calls for every instance. With no process it must
    // return at once: no 'exit' listener, no kill, no taskkill spawn.
    await pg.stop();
    expect(child.on).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("is harmless on an instance that never started", () => {
    const pg = new EmbeddedPostgres({ databaseDir: "unused-never-started", port: 1, persistent: true });
    expect(takePostmasterHandle(pg)).toBeUndefined();
  });
});

describe("stopOwnPostmaster", () => {
  it("asks pg_ctl first when the record still names our postmaster, and kills nothing it stopped", async () => {
    const child = fakeChild();
    const pgCtlStop = vi.fn(async () => {
      child.exitCode = 0;
    });
    const r = await stopOwnPostmaster({ child: child as never, confirmed: async () => true, pgCtlStop, waitMs: 50 });
    expect(pgCtlStop).toHaveBeenCalledOnce();
    expect(child.kill).not.toHaveBeenCalled();
    expect(r).toBe("pg_ctl");
  });

  it("never sends pg_ctl for an unconfirmed record; stops our child by its handle instead", async () => {
    const child = fakeChild();
    const pgCtlStop = vi.fn(async () => {});
    const r = await stopOwnPostmaster({ child: child as never, confirmed: async () => false, pgCtlStop, waitMs: 50 });
    expect(pgCtlStop).not.toHaveBeenCalled();
    expect(child.kill).toHaveBeenCalledOnce();
    expect(r).toBe("killed");
  });

  it("falls back to the handle when pg_ctl did not stop it", async () => {
    const child = fakeChild();
    const r = await stopOwnPostmaster({ child: child as never, confirmed: async () => true, pgCtlStop: async () => {}, waitMs: 50 });
    expect(child.kill).toHaveBeenCalledOnce();
    expect(r).toBe("killed");
  });

  it("does nothing to a child that already exited, or when there is no child", async () => {
    const gone = fakeChild(false);
    expect(await stopOwnPostmaster({ child: gone as never, confirmed: async () => false, pgCtlStop: async () => {}, waitMs: 50 })).toBe("gone");
    expect(gone.kill).not.toHaveBeenCalled();
    expect(await stopOwnPostmaster({ child: undefined, confirmed: async () => false, pgCtlStop: async () => {}, waitMs: 50 })).toBe("gone");
  });
});

describe("no harness stops a cluster through embedded-postgres", () => {
  // pg.stop() is `taskkill /pid <pid> /f /t` on Windows: a tree kill by a
  // pid that may have been reused, and the hard kill that left PG 18
  // io_workers orphaned (helpers/pg-stop.ts). Every harness stops its
  // cluster with helpers/pg-stop.ts stopCluster instead.
  const E2E_DIR = path.resolve(__dirname, "..");
  // This file calls stop() on purpose, on an instance with no process, to
  // prove the library's exit hook then touches nothing.
  const ALLOWED = new Set([path.join(E2E_DIR, "helpers", "pg-handle.test.ts")]);
  const posix = (f: string) => path.relative(E2E_DIR, f).split(path.sep).join("/");
  const usesPg = (text: string) => /from\s+["']embedded-postgres["']/.test(text);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (entry !== "node_modules") walk(full);
      } else if (/\.tsx?$/.test(entry)) files.push(full);
    }
  };
  walk(E2E_DIR);

  it("finds the harness files it guards", () => {
    const names = files.filter((f) => usesPg(readFileSync(f, "utf8"))).map(posix);
    expect(names).toEqual(expect.arrayContaining(["run.ts", "helpers/isolation-probe.ts", "helpers/isolation.test.ts"]));
  });

  it("no file that uses embedded-postgres calls its stop()", () => {
    const offenders = files.filter((f) => {
      if (ALLOWED.has(f)) return false;
      // Code only: the headers that explain why say "pg.stop()" in prose.
      const code = readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      return usesPg(code) && /\.stop\(\s*\)/.test(code);
    });
    expect(offenders.map(posix)).toEqual([]);
  });
});
