/**
 * Did MatchTime answer each inbound DM?
 *
 * An inbound DM is built from the bot log: the `[baileys][msg]` headline
 * (message id, type, length, alt phone), then `[dm] resolved` (the phone)
 * and `[dm] forwarded reply` (handed to /api/whatsapp/dm-reply), or
 * `[dm] nudged` (an image-only DM the bot answered itself), or
 * `dm-reply forward failed`.
 *
 * "Answered" is any of, to the same person, within `replyWindowMs` after it:
 *  - an outbound DM in the bot log (`fromMe=true` on a 1-1 chat), which
 *    covers BotJob, PlatformJob and every other way the bot sends;
 *  - a BotJob or PlatformJob created for that phone (queued, maybe sent
 *    later because of pacing or quiet hours).
 *
 * `/api/whatsapp/dm-reply` stays silent on purpose for some DMs (a thank
 * you, an emoji, a sender in no approved club). The server's answer is not
 * logged on the Pi, so a forwarded DM with no reply is listed as "silent by
 * design?" only when there is a sign of it: a very short body, or a server
 * log line saying it ignored the sender. Everything else is "unanswered".
 */
import type { LogEvent } from "./log-parse";
import { lidOfJid, phoneOfJid } from "./log-parse";

export interface InboundDm {
  at: string;
  chat: string;
  msgId: string | null;
  phone: string | null;
  lid: string | null;
  name: string | null;
  type: string | null;
  bodyLen: number | null;
  forwarded: boolean;
  forwardFailed: boolean;
  nudged: boolean;
}

export interface ReplyEvidence {
  at: string;
  phone: string | null;
  lid: string | null;
  source: "log-out" | "botjob" | "platformjob";
  ref?: string;
}

/** A server-side log line near a forwarded DM (Vercel runtime logs of dm-reply). */
export interface ServerHint {
  at: string;
  text: string;
}

export type DmVerdict =
  | { kind: "answered"; dm: InboundDm; by: ReplyEvidence | "nudge" }
  | { kind: "silent-by-design"; dm: InboundDm; why: string }
  | { kind: "unanswered"; dm: InboundDm }
  | { kind: "forward-failed"; dm: InboundDm }
  | { kind: "not-forwarded"; dm: InboundDm };

const isOneToOne = (chat: string) => !chat.endsWith("@g.us") && chat !== "status@broadcast" && !chat.endsWith("@newsletter") && !chat.endsWith("@broadcast");

/** Inbound DMs, in log order, from parsed events. */
export function extractInboundDms(events: LogEvent[]): InboundDm[] {
  const out: InboundDm[] = [];
  const latestByChat = new Map<string, InboundDm>();
  let latest: InboundDm | null = null;
  for (const e of events) {
    if (e.kind === "wa-msg") {
      if (e.fromMe !== false || e.group === true || !isOneToOne(e.chat) || e.upsert !== "notify") continue;
      const dm: InboundDm = {
        at: e.at,
        chat: e.chat,
        msgId: e.id,
        phone: e.phone ?? phoneOfJid(e.chat),
        lid: lidOfJid(e.chat),
        name: e.name,
        type: e.type,
        bodyLen: e.bodyLen,
        forwarded: false,
        forwardFailed: false,
        nudged: false,
      };
      out.push(dm);
      latestByChat.set(e.chat, dm);
      latest = dm;
    } else if (e.kind === "dm-resolved") {
      const dm = latestByChat.get(e.from);
      if (dm) {
        dm.phone = e.phone ?? dm.phone;
        dm.name = e.name ?? dm.name;
      }
    } else if (e.kind === "dm-forwarded") {
      const dm = latestByChat.get(e.from);
      if (dm) {
        dm.forwarded = true;
        dm.lid = e.lid ?? dm.lid;
        dm.name = dm.name ?? e.name;
      }
    } else if (e.kind === "dm-nudged") {
      const dm = latestByChat.get(e.from);
      if (dm) dm.nudged = true;
    } else if (e.kind === "dm-forward-failed") {
      if (latest) latest.forwardFailed = true;
    }
  }
  return out;
}

/** Outbound 1-1 messages in the bot log, as reply evidence. */
export function extractLogReplies(events: LogEvent[]): ReplyEvidence[] {
  const out: ReplyEvidence[] = [];
  for (const e of events) {
    if (e.kind !== "wa-msg" || e.fromMe !== true || e.group === true || !isOneToOne(e.chat)) continue;
    out.push({ at: e.at, phone: phoneOfJid(e.chat), lid: lidOfJid(e.chat), source: "log-out", ref: e.id ?? undefined });
  }
  return out;
}

export interface CorrelateOptions {
  replyWindowMs: number;
  /** A forwarded DM this short (chars) with no reply is "silent by design?". */
  shortBodyMax?: number;
  /** How close a server hint must be to the DM (either side). */
  hintWindowMs?: number;
}

const samePerson = (dm: InboundDm, r: ReplyEvidence) =>
  (!!dm.phone && !!r.phone && dm.phone === r.phone) || (!!dm.lid && !!r.lid && dm.lid === r.lid);

export function correlateDms(
  dms: InboundDm[],
  replies: ReplyEvidence[],
  opts: CorrelateOptions,
  hints: ServerHint[] = [],
): DmVerdict[] {
  const shortMax = opts.shortBodyMax ?? 4;
  const hintWin = opts.hintWindowMs ?? 90_000;
  return dms.map((dm): DmVerdict => {
    if (dm.forwardFailed) return { kind: "forward-failed", dm };
    if (dm.nudged) return { kind: "answered", dm, by: "nudge" };
    if (!dm.forwarded) return { kind: "not-forwarded", dm };
    const t = Date.parse(dm.at);
    const reply = replies.find((r) => {
      const rt = Date.parse(r.at);
      return rt > t && rt <= t + opts.replyWindowMs && samePerson(dm, r);
    });
    if (reply) return { kind: "answered", dm, by: reply };
    const hint = hints.find((h) => Math.abs(Date.parse(h.at) - t) <= hintWin && /ignor/i.test(h.text));
    if (hint) return { kind: "silent-by-design", dm, why: `server: ${hint.text.slice(0, 90)}` };
    if (dm.type === "chat" && dm.bodyLen !== null && dm.bodyLen <= shortMax) {
      return { kind: "silent-by-design", dm, why: `very short (${dm.bodyLen} chars)` };
    }
    if (dm.type === "sticker") return { kind: "silent-by-design", dm, why: "a sticker" };
    return { kind: "unanswered", dm };
  });
}

export function describeDm(dm: InboundDm): string {
  const who = [dm.name ?? "?", dm.phone ?? "no-phone", dm.lid ? `lid ${dm.lid}` : null].filter(Boolean).join(" ");
  return `${who} type=${dm.type ?? "?"} bodyLen=${dm.bodyLen ?? "?"}`;
}
