import type { NextConfig } from "next";

// The e2e harness only (e2e/helpers/server-mode.ts): its production build
// goes to its own folder so a test run never clobbers a developer's .next,
// with its own tsconfig so Next has no reason to rewrite tsconfig.json for
// that folder's types, and without the type check (the gates run tsc, and
// the dev server the suite used before never type-checked either). Unset,
// as on every real deploy, none of this applies.
const e2eDistDir = process.env.MT_E2E_DIST_DIR;

const nextConfig: NextConfig = {
  ...(e2eDistDir
    ? {
        distDir: e2eDistDir,
        typescript: { ignoreBuildErrors: true, tsconfigPath: "tsconfig.e2e-build.json" },
      }
    : {}),
  // The list poster and team sheet (2026-10-14) read Barlow Condensed from
  // assets/fonts at request time (src/lib/match-graphics-render.tsx); a
  // runtime readFile is not traced on its own, so the fonts are named here.
  outputFileTracingIncludes: {
    "/api/graphics/*": ["./assets/fonts/**/*"],
    // The Posters card's previews (2026-10-14) draw the same graphics.
    "/api/org/graphics/*": ["./assets/fonts/**/*"],
    // A shared /play link's picture (2026-11-03): the fonts and the icon.
    "/play/opengraph-image": ["./assets/fonts/**/*", "./brand/matchtime-icon-192.png"],
    "/play/twitter-image": ["./assets/fonts/**/*", "./brand/matchtime-icon-192.png"],
    // The per-game card picture (#642): it reads the same font and icon.
    "/play/game-image": ["./assets/fonts/**/*", "./brand/matchtime-icon-192.png"],
  },
};

export default nextConfig;
