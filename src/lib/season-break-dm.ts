/**
 * A BREAK BY DM: a season break (2026-10-29) or no games until a declared
 * date (2026-12-05). An organiser DMs MatchTime "no football in December",
 * "cancel all games until 11 January" or "we're back from 4 January". His DM
 * is read by the same admin extractor the groups use (the shared pipeline's
 * model, `extractForRoute("admin_ops")`), and only these readings act;
 * anything else goes on to the other DM handlers:
 *
 *   cancel_match or restore_match with `everyGame`   `cancel-until.ts`, for
 *                                                    any club (Kemal,
 *                                                    2026-12-05: "available
 *                                                    for all groups")
 *   season_break                                     a monthly club's months
 *                                                    (`season-break-words.ts`)
 *
 * Only for an OWNER or ADMIN of exactly one club (with two, which club is
 * the page's question; one monthly club among them keeps its season break,
 * as before). One Haiku call per such DM, none for anybody else.
 */
import { db } from "./db";
import { ORDINARY_MEMBER_WHERE } from "./guest-membership";
import { extractForRoute } from "./pipeline/extractors";
import { extractorStubFromEnv } from "./pipeline/extractor-stub";
import { anthropicModel, type PipelineModel } from "./pipeline/llm";
import { normaliseSquadMode } from "./squad-month-rules";
import { mergeOneReply } from "./pipeline/clause-peel";
import { pickAdminAction } from "./admin-actions";
import { actionsNotDoneLine } from "./multi-instruction-reply";
import type { AdminFacts } from "./pipeline/types";

export interface SeasonBreakDmHandled {
  /** The outcome of the season break or the range. */
  handled: string;
}

const isRange = (a: AdminFacts) => (a.action === "cancel_match" || a.action === "restore_match") && a.everyGame === true;

export async function handleSeasonBreakDm(input: {
  userId: string;
  text: string;
  authorName: string | null;
  replyPhone: string | null;
  now: Date;
  deps?: { model?: PipelineModel | null };
}): Promise<SeasonBreakDmHandled | null> {
  try {
    const clubs = await db.membership.findMany({
      where: { userId: input.userId, leftAt: null, role: { in: ["OWNER", "ADMIN"] }, ...ORDINARY_MEMBER_WHERE },
      select: { org: { select: { id: true, squadMode: true, language: true } } },
    });
    const monthly = clubs.filter((c) => normaliseSquadMode(c.org.squadMode) === "monthly");
    // One club: its range, and its season break when it is monthly. Several
    // with exactly one monthly: that one's season break only.
    const org = clubs.length === 1 ? clubs[0].org : monthly.length === 1 ? monthly[0].org : null;
    if (!org || !input.text.trim()) return null;
    const rangeOk = clubs.length === 1;
    const breakOk = normaliseSquadMode(org.squadMode) === "monthly";
    const model = input.deps?.model === undefined ? (extractorStubFromEnv() ?? (process.env.ANTHROPIC_API_KEY?.trim() ? anthropicModel() : null)) : input.deps.model;
    if (!model) return null;
    const { withOrgAiBudget } = await import("./ai-budget");
    const ex = await withOrgAiBudget(org.id, () =>
      extractForRoute(model, "admin_ops", { id: "dm", body: input.text, authorName: input.authorName, tagged: true, history: [], lastBotPost: null, now: input.now }),
    );
    // The break, wherever it sits among the actions read (2026-11-23,
    // review of #629); any other action is named in the same DM.
    const { picked, others } = pickAdminAction(ex.facts, (a) => (rangeOk && isRange(a)) || (breakOk && a.action === "season_break"));
    if (!picked) return null;
    let r: { outcome: string; replyText: string };
    if (picked.action === "season_break") {
      const { applySeasonBreakWords } = await import("./season-break-words");
      r = await applySeasonBreakWords({ orgId: org.id, breakMonths: picked.breakMonths ?? [], playMonths: picked.playMonths ?? [], lang: org.language, now: input.now });
    } else {
      const { applyCancelUntilWords } = await import("./cancel-until");
      r = await applyCancelUntilWords({
        orgId: org.id,
        mode: picked.action === "cancel_match" ? "cancel" : "restore",
        untilDate: picked.untilDate ?? null,
        backFrom: picked.backFrom ?? null,
        dayPhrase: picked.matchDay?.trim() || null,
        lang: org.language,
        now: input.now,
      });
    }
    const text = mergeOneReply(r.replyText, actionsNotDoneLine(others.map((a) => a.words), org.language)) ?? r.replyText;
    if (input.replyPhone) await db.botJob.create({ data: { orgId: org.id, kind: "dm", phone: input.replyPhone, text } });
    console.info(`[season-break-dm] user=${input.userId} org=${org.id} ${r.outcome}`);
    return { handled: r.outcome };
  } catch (err) {
    console.error("[season-break-dm] failed:", err instanceof Error ? err.message : "failed");
    return null;
  }
}
