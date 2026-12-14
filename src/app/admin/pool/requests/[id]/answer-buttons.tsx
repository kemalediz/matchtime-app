"use client";

import { useState, useTransition } from "react";
import { Check, Loader2, X } from "lucide-react";
import { answerPoolPlayerRequest } from "@/app/actions/pool-player-request";
import { callAction } from "@/lib/action-result";

export function RequestAnswerButtons({
  requestId,
  labels,
}: {
  requestId: string;
  labels: { yes: string; no: string; doneYes: string; doneNo: string; already: string; closed: string };
}) {
  const [pending, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);

  function answer(decision: "yes" | "no") {
    // A thrown error shows the fallback, never its message: Next hides it
    // in production (lib/action-result.ts).
    start(async () => {
      const r = await callAction(() => answerPoolPlayerRequest(requestId, decision), labels.closed);
      if (!r.ok) return setDone(r.message);
      setDone(r.value === "offered" ? labels.doneYes : r.value === "already" ? labels.already : r.value === "declined" || r.value === "not-offered" ? labels.doneNo : labels.closed);
    });
  }

  if (done) return <p className="text-sm text-slate-700" data-testid="pool-request-done">{done}</p>;
  return (
    <div className="flex flex-wrap gap-3">
      <button
        type="button"
        onClick={() => answer("yes")}
        disabled={pending}
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium disabled:opacity-50"
      >
        {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
        {labels.yes}
      </button>
      <button
        type="button"
        onClick={() => answer("no")}
        disabled={pending}
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium disabled:opacity-50"
      >
        <X className="w-4 h-4" />
        {labels.no}
      </button>
    </div>
  );
}
