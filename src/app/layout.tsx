import type { Metadata } from "next";
import localFont from "next/font/local";
import type { CSSProperties } from "react";
import "./globals.css";
import { Providers } from "@/components/providers";
import { AppShell } from "@/components/layout/app-shell";
import { WebAnalytics } from "@/components/web-analytics";
import { SITE_META } from "@/components/landing/landing-content";
import { OPERATOR_LEGAL_NAME, OPERATOR_URL } from "@/lib/site-operator";
import { SITE_OPEN_GRAPH } from "@/lib/page-canonical";

// Fonts are self-hosted (2026-12-04): next/font/google broke the Vercel
// builds, because Turbopack in Next 16.2.1 fails when a font URL in Google's
// CSS contains "&". The files in ./fonts are Google's own latin and
// latin-ext subsets (OFL, licences alongside).
//
// Each family is two faces split by unicode-range, as Google serves them:
// latin is preloaded, and latin-ext (Turkish g, s and dotted I among its
// letters) downloads only when a page uses one of its characters.
// next/font/local cannot give each file of one call its own unicode-range,
// and its options must be written as literals, so every subset is its own
// call with the range spelled out. Only the latin face gets the
// metric-matched Arial fallback (latin-ext lacks the letters the metrics
// are measured on); a fallback on latin-ext would cover every character
// before the latin face is reached, so latin-ext has none and comes first
// in the stack.
//
// Variable files: Inter and Geist Mono cover weights 100 to 900; Plus
// Jakarta Sans keeps the 500 to 800 it was loaded with before.

// Inter for body copy: tightly hinted, great on every device at every
// size. `--font-geist-sans` kept as the CSS variable name so we don't
// have to touch every consumer; it just resolves to Inter now.
const interLatin = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  display: "swap",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const interLatinExt = localFont({
  src: "./fonts/inter-latin-ext.woff2",
  weight: "100 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

// Plus Jakarta Sans for headings on the marketing surface: geometric,
// friendly, holds up at large sizes better than Inter Bold.
const jakartaLatin = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  weight: "500 800",
  display: "swap",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const jakartaLatinExt = localFont({
  src: "./fonts/plus-jakarta-sans-latin-ext.woff2",
  weight: "500 800",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

const geistMonoLatin = localFont({
  src: "./fonts/geist-mono-latin.woff2",
  weight: "100 900",
  display: "swap",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const geistMonoLatinExt = localFont({
  src: "./fonts/geist-mono-latin-ext.woff2",
  weight: "100 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

type LoadedFont = { style: { fontFamily: string } };

/** latin-ext first, then latin with its fallback (see above). */
function fontStack(latinExt: LoadedFont, latin: LoadedFont): string {
  return `${latinExt.style.fontFamily}, ${latin.style.fontFamily}`;
}

// The same three CSS variables as before, set on <html>; globals.css maps
// them to Tailwind's font-sans, font-mono and font-heading.
const fontVariables = {
  "--font-geist-sans": fontStack(interLatinExt, interLatin),
  "--font-display": fontStack(jakartaLatinExt, jakartaLatin),
  "--font-geist-mono": fontStack(geistMonoLatinExt, geistMonoLatin),
} as CSSProperties;

const SITE_URL = process.env.NEXTAUTH_URL?.replace(/\/$/, "") ?? "https://matchtime.ai";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_META.title,
    template: "%s · MatchTime",
  },
  description: SITE_META.description,
  keywords: SITE_META.keywords,
  // The legal business behind the brand (Meta checks the site names it).
  authors: [{ name: OPERATOR_LEGAL_NAME, url: OPERATOR_URL }],
  creator: OPERATOR_LEGAL_NAME,
  publisher: OPERATOR_LEGAL_NAME,
  applicationName: "MatchTime",
  // No og:url and no canonical here: a layout cannot know the page's own
  // URL, and setting the home page here made every page claim the home page
  // as canonical (review 2026-11-15). Public pages set their own with
  // ownPageUrlMetadata; a page without one names none.
  openGraph: SITE_OPEN_GRAPH,
  twitter: {
    card: "summary_large_image",
    title: SITE_META.title,
    description: SITE_META.ogDescription,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  // Meta Business domain verification for matchtime.ai (2026-11-07). The
  // value is public by design: Meta reads it from <head> on the home page.
  verification: {
    other: {
      "facebook-domain-verification": "oaxbhekv080zxhiaamw3mqz86tu6mm",
    },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased" style={fontVariables}>
      <body className="min-h-full bg-slate-50 text-slate-800 font-sans">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
        <WebAnalytics />
      </body>
    </html>
  );
}
