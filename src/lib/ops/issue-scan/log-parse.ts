/**
 * Parser for the Pi bot's logs (`~/matchtime-bot/bot.log` and `bot.err.log`).
 *
 * Every console line has carried an ISO stamp since 8 Dec 2026
 * (whatsapp-bot/src/log-timestamps.ts). Lines without one are the tail of a
 * multi-line entry (a stack trace, a printed object) or Baileys' own pino
 * output; `stampLines` gives each the time of the last stamped line above it,
 * and `parseLine` only reads stamped headlines.
 *
 * The shapes below are the bot's own format strings:
 *  - `[baileys][msg] upsert=… chat=… id=… age=…s group=… fromMe=… sender=…
 *     phone=…(alt) name=… type=… bodyLen=… media=… mentions=…`
 *     (whatsapp-bot/src/baileys/main.ts); the same head with ` skipped: <why>`
 *     (drivers/baileys.ts) for a message the bot does not hand up
 *  - `[dm] resolved from=… phone=… name=…`, `[dm] forwarded reply from=…
 *     authorName=… lid=… alt=phone`, `[dm] nudged non-text reply from=… type=…`,
 *     `dm-reply forward failed:` (index.ts)
 *  - `[platform] DM <id> (<purpose>) sent|FAILED` (platform-jobs.ts)
 *  - `[watchdog] …`, `CRITICAL: [watchdog] …` (baileys/watchdog.ts)
 *  - `MatchTime WhatsApp Bot starting...`, `Client disconnected: …` (index.ts)
 *  - `[rate-limit] DM <key> held…` (scheduler.ts)
 *  - `[baileys warn] smax-invalid (479): stanza rejected by server …
 *     {"msgId":"…"}` (err log)
 *
 * Message text never appears in these lines (only `bodyLen`); the generic
 * error line is cut to a short prefix all the same.
 */

const STAMP_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) (.*)$/;

export interface StampedLine {
  at: string;
  /** The text after the stamp, or the whole line for a continuation. */
  text: string;
  /** True for the stamped headline, false for a continuation line. */
  headline: boolean;
}

/** NUL bytes are stripped (the log has them after a hard power-off). */
export function stampLines(raw: string): StampedLine[] {
  const out: StampedLine[] = [];
  let at: string | null = null;
  for (const line0 of raw.replace(/\u0000/g, "").split(/\r?\n/)) {
    const m = STAMP_RE.exec(line0);
    if (m) {
      at = m[1];
      out.push({ at, text: m[2], headline: true });
    } else if (at && line0.length > 0) {
      out.push({ at, text: line0, headline: false });
    }
  }
  return out;
}

export function inRange(at: string, from: Date, to: Date): boolean {
  const t = Date.parse(at);
  return t >= from.getTime() && t < to.getTime();
}

export type LogEvent =
  | {
      kind: "wa-msg";
      at: string;
      upsert: string;
      chat: string;
      id: string | null;
      group: boolean | null;
      fromMe: boolean | null;
      /** Digits only; the `(alt)` marker is dropped. */
      phone: string | null;
      name: string | null;
      type: string | null;
      bodyLen: number | null;
    }
  | { kind: "unreadable-edit"; at: string; chat: string; id: string | null; encType: string | null; target: string | null; targetFromMe: string | null }
  | { kind: "skipped"; at: string; chat: string; id: string | null; reason: string }
  | { kind: "dm-resolved"; at: string; from: string; phone: string | null; name: string | null }
  | { kind: "dm-forwarded"; at: string; from: string; name: string | null; lid: string | null }
  | { kind: "dm-forward-failed"; at: string }
  | { kind: "dm-nudged"; at: string; from: string; type: string | null }
  | { kind: "platform-dm"; at: string; jobId: string; purpose: string; ok: boolean }
  | { kind: "watchdog-silent"; at: string; seconds: number }
  | { kind: "watchdog-critical"; at: string; text: string }
  | { kind: "watchdog-probe-failed"; at: string; text: string }
  | { kind: "process-start"; at: string }
  | { kind: "disconnect"; at: string; status: string }
  | { kind: "rate-held"; at: string; key: string }
  | { kind: "send-rejected"; at: string; code: string; msgId: string | null }
  | { kind: "error"; at: string; text: string };

const field = (text: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}=(\\S+)`).exec(text);
  return m ? m[1] : null;
};
const bool = (v: string | null): boolean | null => (v === "true" ? true : v === "false" ? false : null);
const digits = (v: string | null): string | null => {
  if (!v || v === "?") return null;
  const d = v.replace(/\(alt\)$/, "").replace(/[^\d]/g, "");
  return d.length > 0 ? d : null;
};
/** A field that can hold spaces (a pushname), read up to the next known key. */
const spaced = (text: string, name: string, next: string): string | null => {
  const m = new RegExp(`\\s${name}=(.*?)\\s${next}=`).exec(text);
  if (!m) return null;
  const v = m[1].trim();
  return v && v !== "?" ? v : null;
};

/** Shortens a free-text error line: ids and numbers masked, at most 100 chars. */
export function errorShape(text: string): string {
  return text
    .replace(/[0-9A-F]{16,}/g, "<id>")
    .replace(/\b[a-z0-9]{20,}\b/g, "<id>")
    .replace(/\d{6,}/g, "<n>")
    .slice(0, 100);
}

const ERRORISH = /\b(error|failed|FAILED|CRITICAL|exception|unhandled|ECONNRESET|ETIMEDOUT)\b/i;
/** Known-noise lines that look like errors but are not (or are counted elsewhere). */
const NOISE = [
  /^\[libsignal\]/,
  /^\[baileys\] connection closed \(status/, // the same event as "Client disconnected:" in bot.log
  /^\[baileys error\] stream errored out/, // followed by a disconnect line
  /^\[smart\] flush .*flushFailures=0 dropped=0\)$/,
  /reactFailures=0 flushFailures=0 dropped=0/,
];

export function parseLine(line: StampedLine): LogEvent | null {
  if (!line.headline) return null;
  const { at, text } = line;

  if (text.startsWith("[baileys][msg] upsert=")) {
    const chat = field(text, "chat") ?? "?";
    const id = field(text, "id");
    const skipIdx = text.indexOf(" skipped: ");
    if (skipIdx >= 0) {
      const reason = text.slice(skipIdx + " skipped: ".length);
      if (reason.startsWith("secretEncryptedMessage")) {
        const enc = /secretEncType=([^)\s]+)/.exec(reason);
        return {
          kind: "unreadable-edit",
          at,
          chat,
          id,
          encType: enc ? enc[1] : null,
          target: field(reason, "target"),
          targetFromMe: field(reason, "targetFromMe"),
        };
      }
      return { kind: "skipped", at, chat, id, reason: reason.slice(0, 80) };
    }
    // A delete or edit handed up as a change is not a new message.
    if (/ duplicate delivery of /.test(text) || / handed up as a change$/.test(text)) return null;
    const bl = field(text, "bodyLen");
    return {
      kind: "wa-msg",
      at,
      upsert: field(text, "upsert") ?? "?",
      chat,
      id,
      group: bool(field(text, "group")),
      fromMe: bool(field(text, "fromMe")),
      phone: digits(field(text, "phone")),
      name: spaced(text, "name", "type"),
      type: field(text, "type"),
      bodyLen: bl !== null && /^\d+$/.test(bl) ? Number(bl) : null,
    };
  }

  if (text.startsWith("[dm] resolved ")) {
    return {
      kind: "dm-resolved",
      at,
      from: field(text, "from") ?? "?",
      phone: digits(field(text, "phone")),
      name: (() => {
        const m = /\sname=(.*)$/.exec(text);
        const v = m ? m[1].trim() : "";
        return v && v !== "?" ? v : null;
      })(),
    };
  }
  if (text.startsWith("[dm] forwarded reply ")) {
    const m = /\sauthorName=(.*?)(?:\slid=|\salt=|$)/.exec(text);
    const name = m ? m[1].trim() : "";
    return { kind: "dm-forwarded", at, from: field(text, "from") ?? "?", name: name && name !== "?" ? name : null, lid: field(text, "lid") };
  }
  if (text.startsWith("[dm] nudged non-text reply ")) {
    return { kind: "dm-nudged", at, from: field(text, "from") ?? "?", type: field(text, "type") };
  }
  if (text.startsWith("dm-reply forward failed")) return { kind: "dm-forward-failed", at };

  const pf = /^\[platform\] DM (\S+) \(([^)]*)\) (sent|FAILED)/.exec(text);
  if (pf) return { kind: "platform-dm", at, jobId: pf[1], purpose: pf[2], ok: pf[3] === "sent" };

  const ws = /^\[watchdog\] no inbound message for (\d+)s/.exec(text);
  if (ws) return { kind: "watchdog-silent", at, seconds: Number(ws[1]) };
  if (text.startsWith("CRITICAL: [watchdog]")) return { kind: "watchdog-critical", at, text: text.slice(0, 160) };
  if (/^\[watchdog\] health probe failed/.test(text)) return { kind: "watchdog-probe-failed", at, text: text.slice(0, 160) };
  if (text.startsWith("[watchdog]")) return null;

  // "WhatsApp bot is ready!" fires on every reconnect; this line only on a
  // new process (index.ts main()).
  if (text.startsWith("MatchTime WhatsApp Bot starting")) return { kind: "process-start", at };
  const dc = /^Client disconnected: .*?\(status ([^,)]+)/.exec(text);
  if (dc) return { kind: "disconnect", at, status: dc[1] };
  if (text.startsWith("Client disconnected:")) return { kind: "disconnect", at, status: "?" };

  const rl = /^\[rate-limit\] DM (\S+) held/.exec(text);
  if (rl) return { kind: "rate-held", at, key: rl[1] };

  const sx = /^\[baileys warn\] smax-invalid \((\d+)\)/.exec(text);
  if (sx) {
    const mid = /"msgId":"([^"]+)"/.exec(text);
    return { kind: "send-rejected", at, code: sx[1], msgId: mid ? mid[1] : null };
  }

  if (NOISE.some((re) => re.test(text))) return null;
  if (ERRORISH.test(text)) return { kind: "error", at, text: errorShape(text) };
  return null;
}

export function parseLog(raw: string): LogEvent[] {
  const out: LogEvent[] = [];
  for (const l of stampLines(raw)) {
    const e = parseLine(l);
    if (e) out.push(e);
  }
  return out;
}

/** Phone from a JID: `447700900123@s.whatsapp.net` / `@c.us`; null for @lid and groups. */
export function phoneOfJid(jid: string): string | null {
  const m = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|c\.us)$/.exec(jid);
  return m ? m[1] : null;
}
export function lidOfJid(jid: string): string | null {
  const m = /^(\d+)(?::\d+)?@lid$/.exec(jid);
  return m ? m[1] : null;
}
