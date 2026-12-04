/**
 * Which server the e2e suite runs against, and when its production build
 * is current. Owner's decision (4 Dec 2026): the suite runs against a
 * production build (`next build` + `next start`); `next dev` grew past
 * 10 GB on Windows during the web specs and starved every other session.
 * The dev server is still reachable, but only by asking for it by name.
 */
import { describe, expect, it } from "vitest";
import {
  E2E_DIST_DIR,
  E2E_DIST_DIR_ENV,
  SERVER_MODE_ENV,
  buildFingerprint,
  resolveServerMode,
  selectionStartsServer,
  serverEnvFor,
  webServerCommand,
} from "./server-mode";

describe("resolveServerMode", () => {
  it("is the production build unless the dev server is asked for by name", () => {
    expect(resolveServerMode({})).toBe("prod");
    expect(resolveServerMode({ [SERVER_MODE_ENV]: "" })).toBe("prod");
    expect(resolveServerMode({ [SERVER_MODE_ENV]: "prod" })).toBe("prod");
    expect(resolveServerMode({ [SERVER_MODE_ENV]: "dev" })).toBe("dev");
  });

  it("refuses a value it does not know rather than guessing", () => {
    expect(() => resolveServerMode({ [SERVER_MODE_ENV]: "1" })).toThrow(/MT_E2E_SERVER/);
    expect(() => resolveServerMode({ [SERVER_MODE_ENV]: "development" })).toThrow(/dev/);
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
