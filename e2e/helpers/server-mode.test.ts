/**
 * Which server the e2e suite runs against, and when its production build
 * is current. Owner's decision (4 Dec 2026): the suite runs against a
 * production build (`next build` + `next start`); `next dev` grew past
 * 10 GB on Windows during the web specs and starved every other session.
 * The dev server is still reachable, but only by asking for it by name.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  E2E_DIST_DIR,
  E2E_DIST_DIR_ENV,
  NEEDS_DEV_SERVER,
  SERVER_MODE_ENV,
  buildFingerprint,
  explicitServerMode,
  needsDevServer,
  serverModeForRun,
  selectionStartsServer,
  serverEnvFor,
  webServerCommand,
} from "./server-mode";

describe("explicitServerMode", () => {
  it("is what MT_E2E_SERVER names, or nothing when it is unset", () => {
    expect(explicitServerMode({})).toBeNull();
    expect(explicitServerMode({ [SERVER_MODE_ENV]: "" })).toBeNull();
    expect(explicitServerMode({ [SERVER_MODE_ENV]: "prod" })).toBe("prod");
    expect(explicitServerMode({ [SERVER_MODE_ENV]: "dev" })).toBe("dev");
  });

  it("refuses a value it does not know rather than guessing", () => {
    expect(() => explicitServerMode({ [SERVER_MODE_ENV]: "1" })).toThrow(/MT_E2E_SERVER/);
    expect(() => explicitServerMode({ [SERVER_MODE_ENV]: "development" })).toThrow(/dev/);
  });
});

describe("serverModeForRun", () => {
  const mode = (files: string[], env: Record<string, string> = {}) => serverModeForRun({ env, files });

  it("serves web specs from the production build", () => {
    expect(mode(["web/pay.spec.ts", "web/rate.spec.ts"])).toBe("prod");
    expect(mode(["e2e/web/pay.spec.ts"])).toBe("prod");
    expect(mode(["e2e\\web\\pay.spec.ts"])).toBe("prod");
  });

  it("keeps the dev server for api/ and sim/, and for an unscoped run", () => {
    expect(mode(["api/admin-group-teams-by-fact.spec.ts"])).toBe("dev");
    expect(mode(["sim/"])).toBe("dev");
    expect(mode([])).toBe("dev");
    // A mixed selection is not a web run.
    expect(mode(["web/pay.spec.ts", "api/x.spec.ts"])).toBe("dev");
  });

  it("puts a web spec that needs the who-is-who stub on the dev server, whatever the env says", () => {
    expect(mode(["web/pool-offer.spec.ts"])).toBe("dev");
    expect(mode(["web/month-payment.spec.ts", "web/play-signup.spec.ts"])).toBe("dev");
    expect(mode(["web/pool-offer.spec.ts"], { [SERVER_MODE_ENV]: "prod" })).toBe("dev");
  });

  it("lets MT_E2E_SERVER choose for everything else", () => {
    expect(mode(["web/pay.spec.ts"], { [SERVER_MODE_ENV]: "dev" })).toBe("dev");
    expect(mode(["api/x.spec.ts"], { [SERVER_MODE_ENV]: "prod" })).toBe("prod");
  });
});

describe("NEEDS_DEV_SERVER", () => {
  const webDir = path.join(process.cwd(), "e2e", "web");

  it("names only spec files that exist", () => {
    for (const f of NEEDS_DEV_SERVER) expect(existsSync(path.join(process.cwd(), "e2e", f)), f).toBe(true);
  });

  it("holds every web spec that reaches the analyze, dm-reply or admin-group route (each can reach personPickerFor)", () => {
    // admin-group, not admin-group-link (the HQ link code never reaches the picker).
    const reaches = /api\/whatsapp\/(analyze|dm-reply|admin-group(?![-\w]))|postAnalyze|from "\.\.\/sim\/|monthly-reader-legacy/;
    const missing = readdirSync(webDir)
      .filter((f) => f.endsWith(".spec.ts"))
      .filter((f) => reaches.test(readFileSync(path.join(webDir, f), "utf8")))
      .map((f) => `web/${f}`)
      .filter((f) => !needsDevServer(f));
    expect(missing).toEqual([]);
  });
});

describe("webServerCommand", () => {
  it("starts the production build with this Node on the run's port", () => {
    const cmd = webServerCommand("prod", 3361, { node: "C:\\node\\node.exe", nextBin: "C:\\repo\\node_modules\\next\\dist\\bin\\next" });
    expect(cmd).toBe(`"C:\\node\\node.exe" "C:\\repo\\node_modules\\next\\dist\\bin\\next" start --port 3361`);
    expect(cmd).not.toMatch(/\bdev\b/);
  });

  it("keeps the old dev command, word for word, for the explicit opt-in", () => {
    expect(webServerCommand("dev", 3105, { node: "node", nextBin: "next" })).toBe("npx next dev --port 3105");
  });
});

describe("serverEnvFor", () => {
  it("points a production server at the harness's own build folder, never .next", () => {
    expect(serverEnvFor("prod")).toEqual({ [E2E_DIST_DIR_ENV]: E2E_DIST_DIR });
    expect(E2E_DIST_DIR).not.toBe(".next");
    expect(E2E_DIST_DIR.startsWith(".e2e/")).toBe(true);
  });

  it("gives the dev server nothing new", () => {
    expect(serverEnvFor("dev")).toEqual({});
  });
});

describe("buildFingerprint", () => {
  const files: Array<[string, number, number]> = [
    ["src/app/page.tsx", 120, 1000],
    ["next.config.ts", 40, 2000],
  ];
  const env = { NEXT_PUBLIC_APP_URL: "http://localhost:3361", ANTHROPIC_API_KEY: "" };

  it("is stable for the same inputs, whatever order they were walked in", () => {
    expect(buildFingerprint({ files, env })).toBe(buildFingerprint({ files: [...files].reverse(), env: { ...env } }));
  });

  it("changes when a source file changes", () => {
    const touched: Array<[string, number, number]> = [["src/app/page.tsx", 121, 1000], files[1]];
    expect(buildFingerprint({ files: touched, env })).not.toBe(buildFingerprint({ files, env }));
  });

  it("changes when the env the build saw changes (a NEXT_PUBLIC_ value is inlined at build time)", () => {
    expect(buildFingerprint({ files, env: { ...env, NEXT_PUBLIC_APP_URL: "http://localhost:3105" } })).not.toBe(
      buildFingerprint({ files, env }),
    );
  });

  it("never carries an env value in clear (a live run's key goes into the build env)", () => {
    const fp = buildFingerprint({ files, env: { ANTHROPIC_API_KEY: "sk-ant-secret-value" } });
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(fp).not.toContain("secret");
  });
});

describe("selectionStartsServer", () => {
  it("is false for a listing, which never boots the web server, so no build is spent on it", () => {
    expect(selectionStartsServer(["--list"])).toBe(false);
    expect(selectionStartsServer(["web/pay.spec.ts", "--list"])).toBe(false);
  });

  it("is true for any real run", () => {
    expect(selectionStartsServer([])).toBe(true);
    expect(selectionStartsServer(["web/pay.spec.ts"])).toBe(true);
  });
});

describe("server choice ignores the case a path was typed in", () => {
  it("needsDevServer matches whatever the case (Windows paths are case-insensitive)", () => {
    expect(needsDevServer("WEB/Play-Signup.spec.ts")).toBe(true);
    expect(needsDevServer("e2e\\Web\\pool-offer.spec.ts")).toBe(true);
  });

  it("a NEEDS_DEV_SERVER spec typed in capitals still gets the dev server; other web specs the production build", () => {
    expect(serverModeForRun({ env: {}, files: ["Web/Play-Signup.spec.ts"] })).toBe("dev");
    expect(serverModeForRun({ env: {}, files: ["WEB/rate.spec.ts"] })).toBe("prod");
  });
});
