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

import { describeDm, londonTime } from "./watch-format.mjs";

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
    /** chat -> pending DM */
    this.pending = new Map();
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
          this.pending.set(e.chat, dm);
          this.counts.dmIn++;
          return [`DM_IN ${t} ${describeDm(dm)}`];
        }
        if (e.fromMe === true) {
          const phone = phoneOfJid(e.chat);
          const lid = lidOfJid(e.chat);
          for (const [chat, dm] of this.pending) {
            if ((phone && dm.phone === phone) || (lid && dm.lid === lid) || chat === e.chat) this.pending.delete(chat);
          }
          this.counts.dmOut++;
          if (!this.printOut) return [];
          return [`DM_OUT ${t} to ${phone ?? (lid ? `lid=${lid}` : e.chat)} len=${e.bodyLen ?? "?"} id=${e.id ?? "?"}`];
        }
        return [];
      }
      case "dm-resolved": {
        const dm = this.pending.get(e.from);
        if (dm) {
          dm.phone = e.phone ?? dm.phone;
          dm.name = e.name ?? dm.name;
        }
        return [];
      }
      case "dm-forwarded": {
        const dm = this.pending.get(e.from);
        if (dm) dm.forwarded = true;
        return [];
      }
      case "dm-nudged":
        this.pending.delete(e.from);
        return [];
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
        this.errSeen.set(e.text, nowMs);
        return this.problem(`BOT_ERR ${t} ${e.text}`);
      }
      default:
        return [];
    }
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
    for (const [chat, dm] of this.pending) {
      if (dm.checkAt <= nowMs) {
        out.push(dm);
        this.pending.delete(chat);
      }
    }
    return out;
  }
}

/** The DM_NO_REPLY line for a DM nothing answered. */
export function formatNoReply(dm, noReplyMs = NO_REPLY_MS) {
  return `DM_NO_REPLY ${londonTime(dm.at)} ${describeDm(dm)} (nothing sent or queued to them within ${Math.round(noReplyMs / 1000)}s${dm.forwarded ? "" : "; the bot never forwarded it"})`;
}
