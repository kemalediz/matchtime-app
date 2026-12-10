/**
 * Bot calls this endpoint on startup with the WhatsApp group's full
 * participant list. Server upserts User + Membership rows for anyone
 * who's in the group but missing from MatchTime's DB.
 *
 * Closes the "lurker gap" — members who were in the group before the
 * bot was added (so group_join never fired) and haven't typed since
 * (so auto-provision via message-analyzer never fired).
 *
 * The upsert loop itself lives in src/lib/participant-sync.ts
 * (importParticipants) so onboarding completion can reuse it to import
 * the participant snapshot taken when the bot was added (Phase 1
 * autonomous onboarding, 2026-06-12). This route is the thin
 * org-lookup + auth wrapper.
 *
 * A first-time joiner the read finds (a join event that was missed) gets
 * the new player welcome DM (10 Dec 2026, src/lib/welcome-dm.ts), only for
 * a club read before and a handful at once (`sweepMayWelcome`). The
 * roster import at club approval (club-approval.ts) welcomes nobody.
 *
 * Auth via WHATSAPP_API_KEY same as the rest of /api/whatsapp/*.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  importParticipants,
  type SnapshotParticipant,
} from "@/lib/participant-sync";
import { queueWelcomeDm } from "@/lib/welcome-dm";
import { sweepMayWelcome } from "@/lib/welcome-dm-rules";

export async function POST(request: Request) {
  const apiKey = request.headers.get("x-api-key");
  if (apiKey !== process.env.WHATSAPP_API_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    groupId?: string;
    participants?: SnapshotParticipant[];
  } | null;
  if (!body?.groupId || !Array.isArray(body.participants)) {
    return NextResponse.json(
      { error: "groupId and participants[] required" },
      { status: 400 },
    );
  }

  const org = await db.organisation.findFirst({
    where: { whatsappGroupId: body.groupId, whatsappBotEnabled: true },
    select: { id: true, name: true, lastParticipantSweepAt: true },
  });
  if (!org) {
    return NextResponse.json({ ok: true, ignored: "unknown-group" });
  }

  const now = new Date();
  const result = await importParticipants(org.id, body.participants);

  // The new player welcome DM (10 Dec 2026) for a join whose event was
  // missed, never a blast: only when the club's previous successful read
  // (`lastParticipantSweepAt`, read above before this read stamps it) was
  // within the last 7 days, and only a handful of first joins
  // (`sweepMayWelcome`). Nobody this read created is welcomed: a number new
  // to MatchTime may have been in the group for weeks, or be a phoneless
  // placeholder's owner (the possible-duplicate notice's set). Once ever.
  const created = new Set(result.createdUserIds ?? []);
  const firstJoins = (result.firstJoinUserIds ?? []).filter((id) => !created.has(id));
  let welcomed = 0;
  if (sweepMayWelcome({ lastSweepAt: org.lastParticipantSweepAt, now, firstJoins: firstJoins.length })) {
    for (const userId of firstJoins) {
      try {
        if ((await queueWelcomeDm({ orgId: org.id, userId, join: "first", now })) === "queued") welcomed++;
      } catch (err) {
        console.error(`[sync-participants] org ${org.id}: welcome DM failed:`, err instanceof Error ? err.message : "failed");
      }
    }
  } else if (firstJoins.length > 0) {
    console.log(`[sync-participants] org ${org.id}: ${firstJoins.length} first join(s), no welcome (too many at once, or no read in the last 7 days)`);
  }

  return NextResponse.json({
    ok: true,
    org: org.name,
    ...result,
    welcomed,
  });
}
