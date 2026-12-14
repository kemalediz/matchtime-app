// Line formats for watch-line.mjs (T604). Pure. One compact line per row or
// event; the first word says what it is, so a session can grep or judge it:
//
//   IN   <time> <club> grp <author> <phone>: <body> [<handledBy> <intent> -> <action>]
//   IN   <time> <club> HQ <sender>: <body> [<outcome>]
//   OUT  <time> <club> HQ MatchTime: <body>
//   OUT  <time> <club> <kind> to <who>: <body> (notif <id> | botjob <id>)
//   OUT  <time> dm <phone> <purpose>: <body> (platform <id> <status>)
//   SEND_FAILED / SEND_STUCK / SEND_UNCONFIRMED  failed, stuck or unacked sends
//   DM_IN / DM_OUT / DM_NO_REPLY / DM_FWD_FAILED  Pi log DM events (no text:
//        the Pi log never holds it, and MatchTime stores no inbound DM)
//   UNREADABLE / SEND_REJECTED / BOT_RESTART / BOT_RECONNECT / BOT_ALERT / BOT_ERR
//   NOTE / WATCH_ERR  the watcher's own state
//
// Times are Europe/London, "dd/mm HH:MM:SS".

export const BODY_MAX = 200;

/** A body on one line: newlines become " / ", runs of space collapse, cut to max. */
export function oneLine(text, max = BODY_MAX) {
  const s = String(text ?? "")
    .replace(/\s*\r?\n\s*/g, " / ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max - 3)}...` : s;
}

const FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** "dd/mm HH:MM:SS" in Europe/London. */
export function londonTime(at) {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  const p = Object.fromEntries(FMT.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month} ${p.hour}:${p.minute}:${p.second}`;
}

const dash = (v) => (v === null || v === undefined || v === "" ? "-" : String(v));

export function formatAnalyzed(r, club) {
  const who = [r.authorName ?? "?", r.authorPhone].filter(Boolean).join(" ");
  return `IN   ${londonTime(r.createdAt)} ${club} grp ${who}: ${oneLine(r.body)} [${r.handledBy} ${dash(r.intent)} -> ${dash(r.action)}]`;
}

export function formatHq(r, club) {
  if (r.fromMatchTime) return `OUT  ${londonTime(r.createdAt)} ${club} HQ MatchTime: ${oneLine(r.text)}`;
  return `IN   ${londonTime(r.createdAt)} ${club} HQ ${r.senderName ?? "?"}: ${oneLine(r.text)} [${dash(r.hqOutcome)}]`;
}

export function formatBotJob(r, club) {
  const where = r.kind === "dm" ? `dm ${r.phone ?? "?"}` : r.kind === "group-poll" ? "grp poll" : "grp";
  const body = r.kind === "group-poll" ? r.pollQuestion ?? r.text : r.text;
  return `OUT  ${londonTime(r.sentAt ?? r.createdAt)} ${club} ${where}: ${oneLine(body)} (botjob ${r.id})`;
}

export function formatPlatformJob(r) {
  const where = r.phone ? `dm ${r.phone}` : r.groupId ? `grp ${r.groupId}` : r.kind;
  const body = r.text ?? (r.templateName ? `[template ${r.templateName}]` : "");
  return `OUT  ${londonTime(r.createdAt)} ${where} ${r.purpose}: ${oneLine(body)} (platform ${r.id} ${r.status})`;
}

/** Who a SentNotification went to: its target user, a BotJob's phone, or the group. */
function notifTarget(r) {
  if (r.targetName || r.targetPhone) return [r.targetName, r.targetPhone].filter(Boolean).join(" ");
  if (r.jobPhone) return r.jobPhone;
  if (r.jobKind && r.jobKind !== "dm") return "group";
  return /dm/.test(r.kind) ? "?" : "group";
}

/**
 * A text the bot sent, from SentNotification once WhatsApp gave it an id
 * (the ack). HQ sends (admin-group-*) read as MatchTime speaking in HQ; a
 * BotJob's send (key botjob-<id>) names the job.
 */
export function formatNotification(r, club) {
  const ref = r.jobId ? `botjob ${r.jobId}` : `notif ${r.id}`;
  if (/^admin-group/.test(r.kind)) return `OUT  ${londonTime(r.createdAt)} ${club ?? "-"} HQ MatchTime: ${oneLine(r.text)} (${ref})`;
  return `OUT  ${londonTime(r.createdAt)} ${club ?? "-"} ${r.kind} to ${notifTarget(r)}: ${oneLine(r.text)} (${ref})`;
}

/** Claimed for sending but never acked with a WhatsApp id: failed, or still held. */
export function formatUnconfirmed(r, club, nowMs) {
  const mins = Math.round((nowMs - Date.parse(r.createdAt)) / 60000);
  const ref = r.jobId ? `botjob ${r.jobId}` : `notif ${r.id}`;
  return `SEND_UNCONFIRMED ${londonTime(r.createdAt)} ${club ?? "-"} ${r.kind} to ${notifTarget(r)}: ${oneLine(r.text, 80)} (${ref}; no WhatsApp id after ${mins}m: failed, or still held)`;
}

export function formatSendFailed(r) {
  return `SEND_FAILED ${londonTime(r.failedAt)} platform ${r.id} ${r.purpose} to ${r.phone ?? r.groupId ?? "?"}: ${oneLine(r.failReason, 120)}`;
}

export function formatStuck(kind, r, club, nowMs) {
  const due = Date.parse(r.sendAfter ?? r.createdAt);
  const mins = Math.round((nowMs - due) / 60000);
  const to = r.phone ? `dm ${r.phone}` : "grp";
  return `SEND_STUCK ${londonTime(due)} ${kind} ${r.id} ${club ?? r.purpose ?? ""} ${to} unsent ${mins}m past due${r.status ? ` (${r.status})` : ""}`;
}

export function describeDm(dm) {
  return `${dm.name ?? "?"} ${dm.phone ?? "no-phone"}${dm.lid ? ` lid=${dm.lid}` : ""} type=${dm.type ?? "?"} len=${dm.bodyLen ?? "?"} id=${dm.msgId ?? "?"}`;
}
