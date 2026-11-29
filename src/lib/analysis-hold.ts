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
 * that is above zero, no post to the players' group is handed out on this
 * poll (`analysisHold`, applied after the outbound guards): none is
 * claimed, so its key stays free and it is composed again on the next poll.
 * The response says `analysisFirst`; the Pi flushes that group at once,
 * waits for the analysis to land, and polls again. That second poll is
 * composed from rows that include those messages.
 *
 * Every players' group post, not only the roster ones: a post is composed
 * from the same rows whatever it says, the delay is the few seconds one
 * analysis takes, and a list of "which posts carry a roster" is one more
 * thing to fall out of date. DMs, reactions and HQ posts are not held. A poll with nothing
 * group-bound due holds nothing and asks for no flush, so the 10-minute
 * batching (the cost control) is untouched on every other poll.
 *
 * Old Pi, no header: `null`, nothing held, exactly as before. The limits
 * live on the Pi (whatsapp-bot/src/scheduler.ts): it counts only messages
 * waiting at the tick's first poll, never one whose analysis already
 * failed or a flush older than a minute, and after two held ticks or two
 * minutes it sends a zero count, so the post goes out regardless.
 */
/** The Pi's count of this group's messages not yet analysed. */
export const ANALYSIS_PENDING_HEADER = "x-mt-analysis-pending";

/** The header as a count; null when absent or not a whole count. */
export function parseAnalysisPending(header: string | null | undefined): number | null {
  if (header == null) return null;
  const raw = header.trim();
  if (!/^\d+$/.test(raw)) return null;
  return Number(raw);
}

/** The posts that go to the players' group: the ones its own messages can
 *  make wrong, and the ones the Pi always sends (never releases). */
const PLAYERS_GROUP_KINDS: ReadonlySet<string> = new Set(["group-message", "group-poll", "bench-prompt"]);

/**
 * The hold for this poll, for `selectDispatchable`, or undefined when there
 * is nothing to wait for (no messages pending, or an older Pi). It is
 * applied AFTER the outbound guards: a post the repetition guard or the
 * hourly ceiling stops is not held, so it can never turn every poll into a
 * flush (review of #643, M2). A held post is not claimed.
 *
 * HQ posts (`admin-group-message`) are NOT held (review of #643, L1). The
 * organisers' squad post is built from the same rows, so it can be a few
 * minutes stale as before; but the count the Pi sends is the players'
 * group's, and a Pi that does not know the admin group releases that post
 * on every poll, which would ask for a flush on every poll. The organisers
 * read and act on it themselves; the players' group is where a wrong count
 * misleads.
 */
export function analysisHold(pending: number | null): ((i: { kind: string }) => boolean) | undefined {
  if (!pending) return undefined;
  return (i) => PLAYERS_GROUP_KINDS.has(i.kind);
}
