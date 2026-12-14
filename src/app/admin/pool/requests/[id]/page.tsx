/**
 * A PLAYER-LIST MEMBER ASKS FOR A PLACE (Kemal, 14 Dec 2026, 10:58, T606):
 * the organisers' answer page, the link in MatchTime's notice. His first
 * name, the game, how far he is and his formats; never his number.
 */
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isOrgAdmin } from "@/lib/org";
import { dayCommaTimeLabel } from "@/lib/i18n/dates";
import { poolDmReplyCopy } from "@/lib/i18n/pool-dm-reply";
import { formatsWords, milesWords } from "@/lib/pool/dm-games-copy";
import { loadPlayerRequest } from "@/lib/pool/player-request";
import { RequestAnswerButtons } from "./answer-buttons";

export default async function PoolPlayerRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const r = await loadPlayerRequest(id);
  if (!r) notFound();
  if (!(await isOrgAdmin(session.user.id, r.orgId))) notFound();
  const c = poolDmReplyCopy(r.lang);
  const decided = r.status === "approved" ? c.page_done_yes : r.status === "declined" ? c.page_done_no : null;

  return (
    <div className="space-y-6 max-w-xl">
      <h2 className="text-lg font-semibold text-slate-800">{c.page_title}</h2>
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-5">
        <p className="text-slate-700">
          {c.page_body({
            name: r.name,
            club: r.club,
            day: dayCommaTimeLabel(r.lang, r.kickoff),
            miles: milesWords(r.lang, r.distanceMiles),
            formats: formatsWords(r.lang, r.formats),
          })}
        </p>
        {r.open ? (
          <RequestAnswerButtons
            requestId={r.id}
            labels={{ yes: c.page_yes, no: c.page_no, doneYes: c.page_done_yes, doneNo: c.page_done_no, already: c.page_already, closed: c.page_closed }}
          />
        ) : (
          <p className="text-sm text-slate-500">{decided ?? c.page_closed}</p>
        )}
      </div>
    </div>
  );
}
