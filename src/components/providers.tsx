"use client";

import { usePathname } from "next/navigation";
import { SessionProvider } from "next-auth/react";
import { Toaster } from "@/components/ui/sonner";
import { sessionProviderStart } from "@/lib/session-provider-start";

export function Providers({ children }: { children: React.ReactNode }) {
  // The magic-link landing starts with no session and fetches none while
  // it signs in (src/lib/session-provider-start.ts). Read once, at mount:
  // the provider takes its starting session only then.
  const pathname = usePathname();
  return (
    <SessionProvider session={sessionProviderStart(pathname)}>
      {children}
      <Toaster />
    </SessionProvider>
  );
}
