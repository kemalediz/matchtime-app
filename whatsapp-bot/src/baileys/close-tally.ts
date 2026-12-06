/**
 * Socket closes, counted per UTC day by status and stream-error tag.
 *
 * ── Why ─────────────────────────────────────────────────────────────
 * Since an `ack` stream error reconnects in-process instead of exiting
 * (connection.ts), a server that keeps closing the socket no longer shows
 * up as systemd restarts. Without a count it would be invisible: each close
 * is one line among thousands in a log nobody reads.
 *
 * The heartbeat would be the better channel, but the server's parser
 * (`parseHeartbeat` in src/lib/bot-health.ts) keeps only a fixed list of
 * counters and drops unknown keys, so reporting these there needs a
 * server-side change. Until then: one CRITICAL line per day, the moment
 * the day reaches `ACK_CLOSE_ALERT_THRESHOLD` ack closes, with that day's
 * counts so far.
 */

/** Ack stream-error closes in one UTC day before the CRITICAL line. */
export const ACK_CLOSE_ALERT_THRESHOLD = 5;

export interface CloseRecord {
  status: number | undefined;
  streamErrorTag?: string;
}

export interface CloseTally {
  record(close: CloseRecord): void;
  /** Today's counts, keyed `"<status>"` or `"<status>/<tag>"` (`"unknown"` with no status). */
  today(): { day: string; counts: Record<string, number> };
}

function keyOf(c: CloseRecord): string {
  const status = c.status === undefined ? "unknown" : String(c.status);
  return c.streamErrorTag ? `${status}/${c.streamErrorTag}` : status;
}

export function createCloseTally(
  deps: { now?(): Date; error?(line: string): void; threshold?: number } = {},
): CloseTally {
  const now = deps.now ?? (() => new Date());
  const error = deps.error ?? ((l: string) => console.error(l));
  const threshold = deps.threshold ?? ACK_CLOSE_ALERT_THRESHOLD;

  let day = "";
  let counts: Record<string, number> = {};
  let ackCloses = 0;
  let alerted = false;

  function roll(): void {
    const d = now().toISOString().slice(0, 10);
    if (d === day) return;
    day = d;
    counts = {};
    ackCloses = 0;
    alerted = false;
  }

  return {
    record(close) {
      roll();
      const key = keyOf(close);
      counts[key] = (counts[key] ?? 0) + 1;
      if (close.streamErrorTag !== "ack") return;
      ackCloses++;
      if (alerted || ackCloses < threshold) return;
      alerted = true;
      const summary = Object.entries(counts)
        .map(([k, n]) => `${k}=${n}`)
        .join(", ");
      error(
        `CRITICAL: [baileys] WhatsApp closed the socket ${ackCloses} times today (${day} UTC) with an ` +
          `<ack> stream error; the bot reconnected each time. Something WhatsApp delivers is going ` +
          `unacked (on 5 to 6 Dec 2026 it was <status> stanzas, see baileys/status-ack.ts). ` +
          `Closes today by kind: ${summary}. Logged once a day.`,
      );
    },
    today() {
      roll();
      return { day, counts: { ...counts } };
    },
  };
}
