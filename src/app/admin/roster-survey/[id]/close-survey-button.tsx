"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Loader2, Lock, Unlock } from "lucide-react";
import { closeSurvey, reopenSurvey } from "@/app/actions/roster-survey";
import { callAction } from "@/lib/action-result";

export function CloseSurveyButton({
  surveyId,
  status,
}: {
  surveyId: string;
  status: string;
}) {
  const [pending, start] = useTransition();

  function toggle() {
    // A thrown error shows the fallback, never its message: Next hides it
    // in production (lib/action-result.ts).
    start(async () => {
      const closing = status === "open";
      const r = await callAction(() => (closing ? closeSurvey(surveyId) : reopenSurvey(surveyId)), "Failed");
      if (!r.ok) toast.error(r.message);
      else toast.success(closing ? "Survey closed." : "Survey reopened.");
    });
  }

  if (status === "open") {
    return (
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium disabled:opacity-50"
      >
        {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
        Close survey
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-sm font-medium disabled:opacity-50"
    >
      {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
      Reopen survey
    </button>
  );
}
