import { describe, it, expect, vi } from "vitest";

// The root layout loads self-hosted fonts and the app shell; neither matters
// to the exported metadata, so they are stubbed to keep this a pure unit
// test. The font stub records every localFont call so the font setup is
// pinned below, and each face reports a family name made from its file.
const localFontCalls = vi.hoisted(() => [] as LocalFontOptions[]);
vi.mock("next/font/local", () => ({
  default: (options: LocalFontOptions) => {
    localFontCalls.push(options);
    const file = String(options.src).replace("./fonts/", "").replace(".woff2", "");
    return { className: "", style: { fontFamily: `'${file}'` } };
  },
}));
// next/font/google broke the Vercel builds (Turbopack 16.2.1 fails when a
// font URL in Google's CSS contains "&"), so the layout must not load it.
vi.mock("next/font/google", () => {
  throw new Error("the root layout must not import next/font/google");
});
vi.mock("../globals.css", () => ({}));
vi.mock("@/components/providers", () => ({ Providers: () => null }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: () => null }));
vi.mock("@/components/web-analytics", () => ({ WebAnalytics: () => null }));

import type { CSSProperties, ReactElement } from "react";
import RootLayout, { metadata } from "../layout";

type LocalFontOptions = {
  src: string;
  weight?: string;
  display?: string;
  preload?: boolean;
  adjustFontFallback?: string | false;
  declarations?: Array<{ prop: string; value: string }>;
};

// Google Fonts' own unicode-range for each subset (the files in
// src/app/fonts are Google's latin and latin-ext subsets).
const LATIN =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
const LATIN_EXT =
  "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF";

describe("Meta (Facebook) domain verification", () => {
  it("publishes the facebook-domain-verification meta tag for matchtime.ai", () => {
    // Renders as <meta name="facebook-domain-verification" content="..." />
    // in <head>. Meta Business checks it to verify the domain.
    expect(metadata.verification?.other?.["facebook-domain-verification"]).toBe(
      "oaxbhekv080zxhiaamw3mqz86tu6mm",
    );
  });
});

describe("Root layout fonts (self-hosted, 2026-12-04)", () => {
  const call = (file: string) => {
    const found = localFontCalls.filter((c) => c.src === `./fonts/${file}.woff2`);
    expect(found, file).toHaveLength(1);
    return found[0];
  };

  it("loads exactly a latin and a latin-ext face for each of the three families", () => {
    expect(localFontCalls.map((c) => c.src).sort()).toEqual([
      "./fonts/geist-mono-latin-ext.woff2",
      "./fonts/geist-mono-latin.woff2",
      "./fonts/inter-latin-ext.woff2",
      "./fonts/inter-latin.woff2",
      "./fonts/plus-jakarta-sans-latin-ext.woff2",
      "./fonts/plus-jakarta-sans-latin.woff2",
    ]);
  });

  it.each([
    ["inter", "100 900"],
    ["plus-jakarta-sans", "500 800"],
    ["geist-mono", "100 900"],
  ])("%s keeps its weights and swap display, latin preloaded, latin-ext on demand", (family, weight) => {
    const latin = call(`${family}-latin`);
    const ext = call(`${family}-latin-ext`);
    for (const face of [latin, ext]) {
      expect(face.weight).toBe(weight);
      expect(face.display).toBe("swap");
    }
    expect(latin.declarations).toEqual([{ prop: "unicode-range", value: LATIN }]);
    expect(ext.declarations).toEqual([{ prop: "unicode-range", value: LATIN_EXT }]);
    // The latin face is preloaded and carries the metric-matched fallback;
    // latin-ext downloads only when a page uses one of its characters
    // (Turkish g, s and dotted I among them) and has no fallback of its
    // own, which would otherwise cover every character before the latin
    // face is reached.
    expect(latin.preload ?? true).toBe(true);
    expect(latin.adjustFontFallback).toBeUndefined();
    expect(ext.preload).toBe(false);
    expect(ext.adjustFontFallback).toBe(false);
  });

  it("sets the same three CSS variables on <html>, each naming both faces", () => {
    const html = RootLayout({ children: null }) as ReactElement<{
      style?: CSSProperties & Record<string, string>;
    }>;
    expect(html.type).toBe("html");
    const style = html.props.style ?? {};
    expect(style["--font-geist-sans"]).toBe("'inter-latin-ext', 'inter-latin'");
    expect(style["--font-display"]).toBe("'plus-jakarta-sans-latin-ext', 'plus-jakarta-sans-latin'");
    expect(style["--font-geist-mono"]).toBe("'geist-mono-latin-ext', 'geist-mono-latin'");
  });
});
