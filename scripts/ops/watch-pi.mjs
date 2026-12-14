// The Pi log half of watch-line.mjs (T604). Pure: fed parsed log events
// (src/lib/ops/issue-scan/log-parse.ts), it returns the lines to print and
// keeps each inbound DM until a reply shows or its no-reply check is due.
//
// MatchTime stores no inbound DM in the database (Adam's 12 Dec 2026 DM left
// no row anywhere), so the Pi log is the only place a DM's arrival shows. The
// log never holds message text, so these lines carry ids, names and numbers.
//
// No-reply check: 120 s after the DM arrived. Measured on the Pi log of 8 to
// 14 Dec 2026: 14 answered DMs got their reply after 15 to 39 s, one after
// 78 s; tagged group messages after 14 to 27 s. 120 s clears the slowest
// normal reply with room to spare. The DB half (BotJob or PlatformJob queued
// for the phone) is checked by the caller before it prints DM_NO_REPLY.

import { createHash } from "node:crypto";
import { describeDm, londonTime } from "./watch-format.mjs";

const hashLine = (raw) => createHash("sha1").update(raw).digest("hex").slice(0, 12);

export const NO_REPLY_MS = 120_000;
export const ERR_DEDUPE_MS = 10 * 60_000;

const oneToOne = (chat) => !chat.endsWith("@g.us") && !chat.endsWith("broadcast") && !chat.endsWith("@newsletter");
const phoneOfJid = (jid) => /^(\d+)(?::\d+)?@(s\.whatsapp\.net|c\.us)$/.exec(jid)?.[1] ?? null;
const lidOfJid = (jid) => /^(\d+)(?::\d+)?@lid$/.exec(jid)?.[1] ?? null;

export class PiTracker {
  constructor(opts = {}) {
    this.noReplyMs = opts.noReplyMs ?? NO_REPLY_MS;
    this.errDedupeMs = opts.errDedupeMs ?? ERR_DEDUPE_MS;
    // DM_OUT lines repeat what the DB half prints (SentNotification "dm"),
    // so they are off unless asked for; outbound DMs still clear pending DMs.
    this.printOut = opts.printOut ?? false;
    /** chat|msgId -> pending DM (a second DM from one chat keeps the first's deadline) */
    this.pending = new Map();
    /** chat -> the latest pending DM of that chat, for resolved/forwarded/nudged */
    this.latest = new Map();
    /** error shape -> last printed ms */
    this.errSeen = new Map();
    this.counts = { dmIn: 0, dmOut: 0, problems: 0 };
  }

  /**
   * @param {any} e a LogEvent
   * @param {number} nowMs wall clock, for the check deadline
   * @returns {string[]}
   */
  feed(e, nowMs) {
    const t = londonTime(e.at);
    switch (e.kind) {
      case "wa-msg": {
        if (e.group === true || !oneToOne(e.chat)) return [];
        if (e.fromMe === false && e.upsert === "notify") {
          const dm = {
            at: e.at,
            chat: e.chat,
            msgId: e.id,
            phone: e.phone ?? phoneOfJid(e.chat),
            lid: lidOfJid(e.chat),
            name: e.name,
            type: e.type,
            bodyLen: e.bodyLen,
            forwarded: false,
            checkAt: nowMs + this.noReplyMs,
          };
          this.pending.set(`${e.chat}|${e.id ?? e.at}`, dm);
          this.latest.set(e.chat, dm);
          this.counts.dmIn++;
          return [`DM_IN ${t} ${describeDm(dm)}`];
        }
        if (e.fromMe === true) {
          const phone = phoneOfJid(e.chat);
          const lid = lidOfJid(e.chat);
          for (const [key, dm] of this.pending) {
            if ((phone && dm.phone === phone) || (lid && dm.lid === lid) || dm.chat === e.chat) this.drop(key, dm);
          }
          this.counts.dmOut++;
          if (!this.printOut) return [];
          return [`DM_OUT ${t} to ${phone ?? (lid ? `lid=${lid}` : e.chat)} len=${e.bodyLen ?? "?"} id=${e.id ?? "?"}`];
        }
        return [];
      }
      case "dm-resolved": {
        const dm = this.latest.get(e.from);
        if (dm) {
          dm.phone = e.phone ?? dm.phone;
          dm.name = e.name ?? dm.name;
        }
        return [];
      }
      case "dm-forwarded": {
        const dm = this.latest.get(e.from);
        if (dm) dm.forwarded = true;
        return [];
      }
      case "dm-nudged": {
        const dm = this.latest.get(e.from);
        if (dm) this.drop(`${dm.chat}|${dm.msgId ?? dm.at}`, dm);
        return [];
      }
      case "dm-forward-failed":
        return this.problem(`DM_FWD_FAILED ${t} the bot could not forward a DM to the server`);
      case "unreadable-edit":
        return this.problem(
          `UNREADABLE ${t} ${e.chat.endsWith("@g.us") ? "grp" : "dm"} ${e.chat} secretEncType=${e.encType ?? "?"} target=${e.target ?? "?"} targetFromMe=${e.targetFromMe ?? "?"} id=${e.id ?? "?"}`,
        );
      case "send-rejected":
        return this.problem(`SEND_REJECTED ${t} WhatsApp refused a send (smax-invalid ${e.code}) msgId=${e.msgId ?? "?"}`);
      case "platform-dm":
        return e.ok ? [] : this.problem(`SEND_FAILED ${t} platform ${e.jobId} (${e.purpose}) failed on the Pi`);
      case "watchdog-critical":
      case "watchdog-probe-failed":
        return this.problem(`BOT_ALERT ${t} ${e.text}`);
      case "process-start":
        return [`BOT_RESTART ${t} the bot process started`];
      case "disconnect":
        return [`BOT_RECONNECT ${t} WhatsApp connection closed (status ${e.status}), reconnecting`];
      case "error": {
        const last = this.errSeen.get(e.text);
        if (last !== undefined && nowMs - last < this.errDedupeMs) return [];
        // Forget shapes older than the dedupe window, so the map stays small.
        for (const [k, ms] of this.errSeen) if (nowMs - ms >= this.errDedupeMs) this.errSeen.delete(k);
        this.errSeen.set(e.text, nowMs);
        return this.problem(`BOT_ERR ${t} ${e.text}`);
      }
      default:
        return [];
    }
  }

  drop(key, dm) {
    this.pending.delete(key);
    if (this.latest.get(dm.chat) === dm) this.latest.delete(dm.chat);
  }

  problem(line) {
    this.counts.problems++;
    return [line];
  }

  /**
   * DMs whose no-reply check is due and that saw no reply in the log. They
   * leave the tracker; the caller checks the DB and prints DM_NO_REPLY.
   * @param {number} nowMs
   */
  due(nowMs) {
    const out = [];
    for (const [key, dm] of this.pending) {
      if (dm.checkAt <= nowMs) {
        out.push(dm);
        this.drop(key, dm);
      }
    }
    return out;
  }
}

/**
 * Why MatchTime is right to stay quiet on this DM, or null. The same
 * exemptions as src/lib/ops/issue-scan/dm-correlate.ts: a very short text
 * (a thank-you, an emoji), a sticker, a reaction; and, from the server log
 * when the caller has it, a sender the server ignored (no club). An image
 * with no caption is nudged by the bot itself and never gets here.
 * @returns {string | null}
 */
export function silentByDesign(dm, shortMax = 4) {
  if (dm.type === "chat" && dm.bodyLen !== null && dm.bodyLen !== undefined && dm.bodyLen <= shortMax) return `very short (${dm.bodyLen} chars)`;
  if (dm.type === "sticker") return "a sticker";
  if (dm.type === "reaction") return "a reaction";
  if (dm.serverIgnored) return `server: ${dm.serverIgnored}`;
  return null;
}

/** The DM_NO_REPLY line for a DM nothing answered. */
export function formatNoReply(dm, noReplyMs = NO_REPLY_MS) {
  const notes = [`nothing sent or queued to them within ${Math.round(noReplyMs / 1000)}s`];
  if (!dm.forwarded) notes.push("the bot never forwarded it");
  if (!dm.phone) notes.push("no phone known, so queued replies were not checked");
  return `DM_NO_REPLY ${londonTime(dm.at)} ${describeDm(dm)} (${notes.join("; ")})`;
}

/**
 * Where the Pi stream resumes after a drop, per log file. `tail -F a b`
 * prints "==> path <==" before each file's lines, and the two files' stamps
 * interleave, so one stamp for both would drop the error log's lines. Per
 * file: a line older than the last stamp is skipped; one with the same stamp
 * is skipped only if that exact line was already seen.
 */
export class StreamResume {
  /**
   * @param {{ last?: Record<string, string>, same?: Record<string, string[]> }} [saved] from the cursor file
   * @param {string} [startAt] lines before this are skipped for a file with no saved stamp
   */
  constructor(saved = {}, startAt = new Date().toISOString()) {
    this.startAt = startAt;
    this.last = { ...(saved.last ?? {}) };
    /** file -> Set of hashes of the lines seen at the last stamp */
    this.same = new Map(Object.entries(saved.same ?? {}).map(([f, hs]) => [f, new Set(hs)]));
    this.file = "?";
    /** files whose first line in this stream was already checked for a gap */
    this.checked = new Set();
  }

  /** A new ssh stream started: the gap check runs again per file. */
  restart() {
    this.checked = new Set();
    this.file = "?";
  }

  /**
   * One raw line from the stream. Returns { header } for a file header,
   * { accept: false } to skip, or { accept: true, gap? } where gap names a
   * hole the 2000-line backlog could not cover.
   */
  line(raw, stamp) {
    const hdr = /^==> (.+) <==$/.exec(raw);
    if (hdr) {
      this.file = hdr[1].split("/").pop();
      return { header: this.file };
    }
    if (!stamp) return { accept: false };
    const f = this.file;
    const last = this.last[f] ?? this.startAt;
    let gap = null;
    if (!this.checked.has(f)) {
      this.checked.add(f);
      if (this.last[f] && stamp > this.last[f]) gap = `${f}: the backlog starts at ${stamp}, after the last line seen (${this.last[f]}); lines between may be missed`;
    }
    if (stamp < last) return { accept: false, gap };
    const h = hashLine(raw);
    if (stamp === last) {
      const seen = this.same.get(f);
      if (seen?.has(h)) return { accept: false, gap };
      if (seen) seen.add(h);
      else this.same.set(f, new Set([h]));
      return { accept: true, gap };
    }
    this.last[f] = stamp;
    this.same.set(f, new Set([h]));
    return { accept: true, gap };
  }

  /** What the cursor file keeps, so a restart resumes where this left off. */
  toJSON() {
    return { last: { ...this.last }, same: Object.fromEntries([...this.same].map(([f, hs]) => [f, [...hs]])) };
  }
}
