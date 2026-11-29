/**
 * DID THE RESTARTED BOT COME BACK? (2026-11-29)
 *
 * Asked by `scripts/pi-autodeploy.sh` after `deploy-pi.sh` restarts the
 * bot for a new build, every 15 seconds for about two minutes:
 * `GET /api/whatsapp/restart-health?since=<when the restart began>`.
 *
 * The bot posts a heartbeat (`/api/whatsapp/heartbeat`) 15 seconds after
 * it is connected to WhatsApp and has read its clubs, carrying the time
 * its process started. A new `processStartedAt` is always written (it is
 * one of the fields `heartbeatNeedsWrite` treats as a change), so a
 * `BotHealth` row with `processStartedAt >= since` for a monitored club
 * proves the new process is up, connected and reaching the app. Both
 * times come from the Pi's own clock, so server clock skew cannot matter.
 *
 * Not healthy in time: the Pi rolls back to the previous build. The rule
 * is `restartHealthDecision` in `src/lib/restart-window-rules.ts`.
 *
 * Read-only: two small indexed reads. Same auth as every other Pi call.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { servingClubWhere } from "@/lib/club-approval";
import { LIVE_ORG_WHERE } from "@/lib/org-lifecycle";
import { restartHealthDecision } from "@/lib/restart-window-rules";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const expected = process.env.WHATSAPP_API_KEY;
  if (!expected || request.headers.get("x-api-key") !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const raw = new URL(request.url).searchParams.get("since");
  const since = raw ? new Date(raw) : null;
  if (!since || Number.isNaN(since.getTime())) {
    return NextResponse.json({ error: "since (an ISO date) required" }, { status: 400 });
  }

  try {
    // The clubs the Pi monitors: the bot-health cron's set, not dormant.
    const orgs = await db.organisation.findMany({
      where: { ...servingClubWhere(), ...LIVE_ORG_WHERE, whatsappBotEnabled: true, whatsappGroupId: { not: null } },
      select: { id: true },
    });
    const ids = orgs.map((o) => o.id);
    const reported = ids.length
      ? await db.botHealth.count({ where: { orgId: { in: ids }, processStartedAt: { gte: since } } })
      : 0;
    return NextResponse.json(restartHealthDecision({ expected: ids.length, reported }));
  } catch (err) {
    console.error("[restart-health] read failed:", err);
    return NextResponse.json({ error: "read failed" }, { status: 500 });
  }
}
