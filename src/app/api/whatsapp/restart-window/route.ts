/**
 * MAY THE PI RESTART THE BOT NOW? (2026-11-29)
 *
 * Asked by `scripts/pi-autodeploy.sh` before it restarts the bot for a
 * new build. Answers `allowed: false` while a live club has a match
 * kicking off within the next 2 hours or one that kicked off within the
 * last hour; the rules are in `src/lib/restart-window-rules.ts`.
 *
 * Read-only: one bounded read of the matches in that three-hour range.
 * Same auth as every other Pi call (`x-api-key` = WHATSAPP_API_KEY).
 * The Pi fails CLOSED: anything but a 200 carrying `"allowed":true`
 * means no restart, so an error here costs a deploy five minutes, never
 * a club a message.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { restartWindowDecision, restartWindowRange } from "@/lib/restart-window-rules";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const expected = process.env.WHATSAPP_API_KEY;
  if (!expected || request.headers.get("x-api-key") !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const { from, to } = restartWindowRange(now);
  try {
    const rows = await db.match.findMany({
      where: { date: { gte: from, lte: to }, status: { not: "CANCELLED" } },
      select: {
        status: true,
        date: true,
        activity: {
          select: {
            org: {
              select: {
                name: true,
                approvalStatus: true,
                dormantAt: true,
                billingStatus: true,
                whatsappBotEnabled: true,
                whatsappGroupId: true,
              },
            },
          },
        },
      },
    });
    const decision = restartWindowDecision(
      now,
      rows.map((r) => ({ status: r.status, date: r.date, org: r.activity.org })),
    );
    return NextResponse.json({ ...decision, now: now.toISOString() });
  } catch (err) {
    console.error("[restart-window] read failed:", err);
    return NextResponse.json({ error: "read failed" }, { status: 500 });
  }
}
