/**
 * NO GROUP POST WHILE THE GROUP'S MESSAGES ARE STILL UNREAD (Sutton FC,
 * Sun 29 Nov 2026). Pure: no database.
 *
 * The Pi buffers a group's messages and sends them to the analyzer in
 * batches, every 10 minutes (whatsapp-bot/src/smart-analysis.ts). Every
 * scheduled post is composed here on the server, at the poll that hands it
 * out (/api/whatsapp/due-posts → `computeDuePosts`), from the attendance
 * rows as they are at that moment. So a player's "In" written at 16:54 that
 * was still in the Pi's buffer when the 17:00 post was composed was simply
 * not in it: the post listed 12 and asked for 2 more, and the "In" was
 * analysed at 17:02.
 *
 * The rule: the Pi says, on every poll, how many of this group's messages it
 * holds that the analyzer has not seen yet (`ANALYSIS_PENDING_HEADER`). While
 * that is above zero, no GROUP post is handed out on this poll: none is
 * claimed, so its key stays free and it is composed again on the next poll.
 * The response says `analysisFirst`; the Pi flushes that group at once,
 * waits for the analysis to land, and polls again. That second poll is
 * composed from rows that include those messages.
 *
 * Every group post, not only the roster ones: a post is composed from the
 * same rows whatever it says, the delay is the few seconds one analysis
 * takes, and a list of "which posts carry a roster" is one more thing to
 * fall out of date. DMs and reactions are not held. A poll with nothing
 * group-bound due holds nothing and asks for no flush, so the 10-minute
 * batching (the cost control) is untouched on every other poll.
 *
 * Old Pi, no header: `null`, nothing held, exactly as before. The Pi does
 * not count a message whose analysis has already failed once, so a broken
 * analyzer can never hold a group's posts for good.
 */
import { isGroupDirected } from "./dispatch-claim";

/** The Pi's count of this group's messages not yet analysed. */
export const ANALYSIS_PENDING_HEADER = "x-mt-analysis-pending";

/** The header as a count; null when absent or not a whole count. */
export function parseAnalysisPending(header: string | null | undefined): number | null {
  if (header == null) return null;
  const raw = header.trim();
  if (!/^\d+$/.test(raw)) return null;
  return Number(raw);
}

/**
 * Split a poll's instructions: `send` goes on to the claim as before,
 * `held` (keys, for the log) waits for the next poll. `analysisFirst` tells
 * the Pi to flush the group and poll again.
 */
export function holdGroupPostsForAnalysis<T extends { kind: string; key: string }>(
  instructions: T[],
  pending: number | null,
): { send: T[]; held: string[]; analysisFirst: boolean } {
  if (!pending) return { send: instructions, held: [], analysisFirst: false };
  const send: T[] = [];
  const held: string[] = [];
  for (const i of instructions) {
    if (isGroupDirected(i.kind)) held.push(i.key);
    else send.push(i);
  }
  return { send, held, analysisFirst: held.length > 0 };
}
