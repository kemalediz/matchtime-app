"use server";

/**
 * A PLAYER-LIST MEMBER'S OWN REQUEST: the organiser's answer (Kemal,
 * 14 Dec 2026, 10:58, T606). Yes or no on the answer page the notice
 * links to (`/admin/pool/requests/[id]`). OWNER or ADMIN of the request's
 * club only. Every rule is in src/lib/pool/player-request.ts; this only
 * checks who is asking.
 */
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isOrgAdmin } from "@/lib/org";
import { answerPlayerRequest, playerRequestPath, type PlayerRequestAnswer } from "@/lib/pool/player-request";
import { poolEnvForRequest } from "@/lib/pool/switch-env";

export async function answerPoolPlayerRequest(requestId: string, decision: "yes" | "no"): Promise<PlayerRequestAnswer | "not-allowed"> {
  const userId = (await auth())?.user?.id ?? null;
  if (!userId || typeof requestId !== "string" || (decision !== "yes" && decision !== "no")) return "not-allowed";
  const r = await db.poolPlayerRequest.findUnique({ where: { id: requestId }, select: { orgId: true } });
  if (!r || !(await isOrgAdmin(userId, r.orgId))) return "not-allowed";
  const answer = await answerPlayerRequest(requestId, decision, userId, new Date(), await poolEnvForRequest());
  revalidatePath(playerRequestPath(requestId));
  return answer;
}
