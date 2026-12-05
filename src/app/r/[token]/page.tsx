"use client";

/**
 * Magic-link landing page.
 *
 * URL shape: /r/[token]
 *
 * Flow:
 *   1. On mount, call signIn("magic-link", { token, redirect: false }).
 *   2. On success, verify the token client-side (just to read the intended
 *      destination from its payload) and redirect there.
 *   3. On failure, show a clear error + a "Go to sign in" link.
 *      EXCEPT an EXPIRED link of ours (2026-10): the server says where it
 *      was going, and the holder is sent to /login with a notice and
 *      that page to carry on to after signing in (src/lib/expired-link.ts).
 *
 * TODO (tomorrow): the rating page itself. Today this just lands the player
 * on /matches/[matchId]/rate as-is (the page exists but still has the
 * slider-based UI; we'll replace it with a tighter tap-through design in the
 * next session).
 */
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import Link from "next/link";
import { t } from "@/lib/i18n/t";
import { useBrowserLang } from "@/lib/i18n/browser-lang";
import { magicLinkLanding } from "@/lib/magic-link-landing";

export default function MagicLinkLandingPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  // Kept in a ref: `update` changes whenever the session does, and the
  // landing below must run once per token, not again on that change.
  const { update } = useSession();
  const updateRef = useRef(update);
  useEffect(() => {
    updateRef.current = update;
  }, [update]);
  const [state, setState] = useState<"verifying" | "ok" | "error">("verifying");
  // The visitor is not signed in, so the card is in their browser's language.
  const s = t(useBrowserLang());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Every exit is decided in src/lib/magic-link-landing.ts.
      const outcome = await magicLinkLanding(token ?? "", {
        resolve: async (codeOrToken) => {
          const res = await fetch(`/api/r/${encodeURIComponent(codeOrToken)}`);
          const data = res.ok ? await res.json().catch(() => null) : null;
          return { status: res.status, token: typeof data?.token === "string" ? data.token : undefined };
        },
        signIn: (realToken) => signIn("magic-link", { token: realToken, redirect: false }),
        cancelled: () => cancelled,
      });
      if (!outcome || cancelled) return;
      // This page starts the client session as "none" and asks for none
      // (src/lib/session-provider-start.ts). Only a successful sign-in
      // loads the new one, so the other exits must not leave the app
      // believing nobody is signed in:
      if (outcome.kind === "expired") {
        // A full page load, which starts the session afresh.
        window.location.replace(outcome.to);
      } else if (outcome.kind === "error") {
        setState("error");
        // Load whoever is really signed in (still the old session, if any).
        void updateRef.current();
      } else {
        setState("ok");
        router.replace(outcome.to);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, router]);

  return (
    <div className="min-h-screen flex items-center justify-center px-6 bg-gradient-to-br from-slate-900 via-blue-900 to-slate-900">
      <div className="bg-white rounded-2xl shadow-xl p-8 max-w-sm w-full text-center">
        <h1 className="text-2xl font-bold text-slate-800">MatchTime</h1>

        {state === "verifying" && (
          <div className="mt-6">
            <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm text-slate-500 mt-4">Signing you in…</p>
          </div>
        )}

        {state === "ok" && (
          <p className="text-sm text-slate-500 mt-4">Signed in, redirecting…</p>
        )}

        {state === "error" && (
          <div className="mt-6">
            <div data-testid="link-invalid" className="p-3 bg-red-50 text-red-700 rounded-lg text-sm">
              {s.link_invalid}
            </div>
            <Link
              href="/login"
              className="inline-flex items-center justify-center mt-4 px-5 h-11 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
            >
              {s.link_go_sign_in}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
