// Read-only live watch of MatchTime's WhatsApp conversations in production
// (T604; HomeTenant's scripts/ops/watch-line.mjs technique).
//
//   node --env-file=.env --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//        scripts/ops/watch-line.mjs [--every 60] [--cursor .tmpq/watch-cursor.json] [--no-pi] [--no-db] [--once]
//        [--dm-out]           (also print each outbound DM seen in the Pi log)
//        [--pi-since <ISO>]   (replay Pi log lines from this stamp, within the last 2000 lines)
//
// Run it under a process monitor for the whole session: every stdout line is
// one event. Two sources in one process:
//
//  1. The prod DB, polled every --every seconds (default 60), each poll ONE
//     `BEGIN READ ONLY` transaction with `SET LOCAL statement_timeout` and a
//     ROLLBACK (never a session SET, never a write). It prints every new
//     conversation row, both directions, with the words MatchTime stored:
//       inbound group messages   AnalyzedMessage (orgId, createdAt index)
//       inbound HQ messages      AdminGroupMessage (orgId, createdAt index)
//       every text the bot SENT  SentNotification once acked with a WhatsApp
//                                id (primary key range, cuidFloor). A BotJob's
//                                send is the row keyed botjob-<id>; a BotJob
//                                closed without sending (a paused club's
//                                resume, a team sheet skipped as unchanged)
//                                has no such row and never prints.
//       platform DMs             PlatformJob (175 rows; see below)
//     plus SEND_FAILED, SEND_STUCK (unsent 5+ minutes past due, paused and
//     muted clubs left out) and SEND_UNCONFIRMED (claimed, no WhatsApp id
//     after 5 minutes: the Pi acks a failed DM without one).
//  2. The Pi's bot log, streamed over ssh (`tail -F`), because MatchTime stores
//     no inbound DM: DM_IN per DM, DM_NO_REPLY when nothing was sent or
//     queued to the sender 120 s after their DM (short texts, stickers and
//     reactions exempt), and every send failure, unreadable message, restart
//     and bot error at once.
//
// The cursor (default .tmpq/watch-cursor.json, gitignored) survives restarts:
// nothing missed between runs, nothing printed twice (watch-cursor.mjs). It
// also keeps where the Pi stream got to, per log file.
//
// Read-only and $0: no model, no send, no queue, no restart, no deploy.
//
// Needs Node 22.18+ (it imports the TypeScript log parser in
// src/lib/ops/issue-scan/log-parse.ts directly, with type stripping).

import "./tz-utc.mjs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { parseLine } from "../../src/lib/ops/issue-scan/log-parse.ts";
import { useUtcTimestamps } from "./pg-utc.mjs";
import { advance, cuidFloor, DEFAULT_CURSOR_PATH, MAX_LOOKBACK_MS, markSeen, readCursorText, startState, unseen, writeCursorAtomic } from "./watch-cursor.mjs";
import { formatAnalyzed, formatHq, formatNotification, formatPlatformJob, formatSendFailed, formatStuck, formatUnconfirmed } from "./watch-format.mjs";
import { formatNoReply, PiTracker, silentByDesign, StreamResume } from "./watch-pi.mjs";

const PI_HOST = "davidediz@matchtime-pi.tail1437f5.ts.net";
const PI_FILES = "~/matchtime-bot/bot.log ~/matchtime-bot/bot.err.log";
/** Re-read window: long enough for a send claimed now to be acked and printed. */
const OVERLAP_MS = 15 * 60_000;
const UNCONFIRMED_MS = 5 * 60_000;
const ANNOUNCE_KEEP_MS = 24 * 3600e3;

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : dflt;
};
const flag = (name) => process.argv.includes(name);

const everyMs = Math.max(10, Number(arg("--every", "60"))) * 1000;
const cursorFile = arg("--cursor", DEFAULT_CURSOR_PATH);
const once = flag("--once");
const noDb = flag("--no-db");
const noPi = flag("--no-pi");

// One line per write, so a monitor sees each event the moment it happens.
const say = (line) => process.stdout.write(`${line}\n`);

// ── cursor ──────────────────────────────────────────────────────────────
const cursorText = readCursorText(cursorFile);
let savedPi = {};
let savedFrom = null;
try {
  const parsed = cursorText ? JSON.parse(cursorText) : null;
  savedPi = parsed?.pi ?? {};
  savedFrom = parsed?.from ?? null;
} catch {
  /* a broken file starts fresh */
}
let state = startState(cursorText, Date.now());
if (savedFrom && Date.parse(savedFrom) < Date.now() - MAX_LOOKBACK_MS) {
  say(`NOTE the cursor was at ${savedFrom}, more than 2 hours ago: reading from ${state.from}; rows before that are not shown`);
}
const resume = new StreamResume(savedPi, arg("--pi-since", new Date().toISOString()));
const saveCursor = () => writeCursorAtomic(cursorFile, { ...state, pi: resume.toJSON() });

// ── DB ──────────────────────────────────────────────────────────────────
const pg = useUtcTimestamps(createRequire(path.join(process.cwd(), "package.json"))("pg"));
let client = null;
async function db() {
  if (!client) {
    if (!process.env.DATABASE_URL) throw new Error("no DATABASE_URL (run with --env-file=.env)");
    // Timeouts: a stalled pooler must not block the loop.
    const fresh = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000, query_timeout: 20_000 });
    // An idle client the server drops emits 'error'; unheard, node exits.
    fresh.on("error", () => {
      if (client === fresh) client = null;
    });
    await fresh.connect();
    client = fresh;
  }
  return client;
}
function dropClient() {
  const broken = client;
  client = null;
  broken?.end().catch(() => {});
}

/**
 * Runs fn inside one read-only transaction, always rolled back. Calls are
 * queued: the poll and a DM check share one connection, and two
 * transactions must never interleave on it.
 */
let lock = Promise.resolve();
function readOnly(fn) {
  const run = lock.then(() => readOnlyNow(fn));
  lock = run.catch(() => {});
  return run;
}
async function readOnlyNow(fn) {
  const c = await db();
  await c.query("BEGIN READ ONLY");
  try {
    await c.query("SET LOCAL statement_timeout = '15s'");
    return await fn(c);
  } finally {
    await c.query("ROLLBACK").catch(() => {});
  }
}

// The columns are timestamp without time zone holding UTC (Prisma).
const iso = (col) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
/** key -> ms first announced; pruned after a day. */
const announced = new Map();
function announceOnce(key, nowMs) {
  for (const [k, ms] of announced) if (nowMs - ms > ANNOUNCE_KEEP_MS) announced.delete(k);
  if (announced.has(key)) return false;
  announced.set(key, nowMs);
  return true;
}
let dbDown = false;

async function pollDb() {
  const pollStart = Date.now();
  try {
    await readOnly(async (c) => {
      // Every poll: a club added a minute ago is read at once (a tiny table).
      const orgRows = (await c.query(`SELECT id, name FROM "Organisation"`)).rows;
      const ids = orgRows.map((o) => o.id);
      const names = new Map(orgRows.map((o) => [o.id, o.name]));
      const club = (id) => (id ? names.get(id) ?? id : null);
      const from = state.from;
      const rows = [];

      const am = await c.query(
        `SELECT id, "orgId", "groupId", "authorName", "authorPhone", body, "handledBy", intent, action, "createdAt", ${iso('"createdAt"')} AS at
           FROM "AnalyzedMessage" WHERE "orgId" = ANY($1) AND "createdAt" > $2 ORDER BY "createdAt", id`,
        [ids, from],
      );
      for (const r of am.rows) rows.push({ key: `am:${r.id}`, at: r.at, line: formatAnalyzed(r, club(r.orgId)) });

      // Inbound HQ only: MatchTime's own HQ sends print from SentNotification.
      const hq = await c.query(
        `SELECT a.id, a."orgId", a."fromMatchTime", a.text, a."hqOutcome", a."createdAt", u.name AS "senderName", ${iso('a."createdAt"')} AS at
           FROM "AdminGroupMessage" a LEFT JOIN "User" u ON u.id = a."senderUserId"
          WHERE a."orgId" = ANY($1) AND a."createdAt" > $2 AND a."fromMatchTime" = false ORDER BY a."createdAt", a.id`,
        [ids, from],
      );
      for (const r of hq.rows) rows.push({ key: `hq:${r.id}`, at: r.at, line: formatHq(r, club(r.orgId)) });

      // Every text the bot was handed. The row is written at the CLAIM with
      // the text, and gets its waMessageId when the Pi acks the send; a claim
      // the Pi releases unsent is deleted. So: printed once it has an id;
      // SEND_UNCONFIRMED when it has none 5 minutes on. Rows with no text are
      // bookkeeping markers. No createdAt index: the primary key range does
      // the work (cuidFloor). A BotJob's send is keyed botjob-<id>.
      const sn = await c.query(
        `SELECT s.id, s.kind, s.text, s."waMessageId", s."createdAt", u.name AS "targetName", u."phoneNumber" AS "targetPhone",
                COALESCE(a."orgId", b."orgId") AS "orgId", b.id AS "jobId", b.phone AS "jobPhone", b.kind AS "jobKind",
                ${iso('s."createdAt"')} AS at
           FROM "SentNotification" s
           LEFT JOIN "User" u ON u.id = s."targetUser"
           LEFT JOIN "Match" m ON m.id = s."matchId"
           LEFT JOIN "Activity" a ON a.id = m."activityId"
           LEFT JOIN "BotJob" b ON left(s.key, 7) = 'botjob-' AND b.id = substr(s.key, 8)
          WHERE s.id > $1 AND s."createdAt" > $2 AND s.text IS NOT NULL AND s.text <> ''
          ORDER BY s."createdAt", s.id`,
        [cuidFloor(Date.parse(from)), from],
      );
      for (const r of sn.rows) {
        if (r.waMessageId) rows.push({ key: `sn:${r.id}`, at: r.at, line: formatNotification(r, club(r.orgId)) });
        else if (pollStart - Date.parse(r.at) > UNCONFIRMED_MS && announceOnce(`snu:${r.id}`, pollStart)) say(formatUnconfirmed(r, club(r.orgId), pollStart));
      }

      // PlatformJob has no createdAt index and hand-made ids, but holds 175
      // rows (14 Dec 2026): this reads the whole small table once a minute.
      const pj = await c.query(
        `SELECT id, kind, phone, "groupId", text, purpose, status, "templateName", "createdAt", ${iso('"createdAt"')} AS at
           FROM "PlatformJob" WHERE "createdAt" > $1 ORDER BY "createdAt", id`,
        [from],
      );
      for (const r of pj.rows) rows.push({ key: `pj:${r.id}`, at: r.at, line: formatPlatformJob(r) });

      const failed = await c.query(
        `SELECT id, purpose, phone, "groupId", "failReason", "failedAt", ${iso('"failedAt"')} AS at
           FROM "PlatformJob" WHERE status = 'failed' AND "failedAt" > $1 ORDER BY "failedAt", id`,
        [from],
      );
      for (const r of failed.rows) rows.push({ key: `pf:${r.id}`, at: r.at, line: formatSendFailed(r) });

      const fresh = unseen(rows, state.seen).sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
      for (const r of fresh) say(r.line);
      state = markSeen(state, fresh);

      // Stuck sends, each announced once a day. Not a paused or muted club
      // (MatchTime is quiet there on purpose), not due in the future, not
      // older than a day.
      const stuckPj = await c.query(
        `SELECT id, purpose, phone, status, "sendAfter", "createdAt" FROM "PlatformJob"
          WHERE status IN ('queued', 'claimed')
            AND COALESCE("sendAfter", "createdAt") BETWEEN now() - interval '1 day' AND now() - interval '5 minutes'`,
      );
      for (const r of stuckPj.rows) if (announceOnce(`pj:${r.id}`, pollStart)) say(formatStuck("platform", r, null, pollStart));
      const stuckBj = await c.query(
        `SELECT b.id, b."orgId", b.kind, b.phone, b."sendAfter", b."createdAt" FROM "BotJob" b JOIN "Organisation" o ON o.id = b."orgId"
          WHERE b."orgId" = ANY($1) AND b."sentAt" IS NULL AND o."billingStatus" <> 'paused' AND o."whatsappBotEnabled" = true
            AND COALESCE(b."sendAfter", b."createdAt") BETWEEN now() - interval '1 day' AND now() - interval '5 minutes'`,
        [ids],
      );
      for (const r of stuckBj.rows) if (announceOnce(`bj:${r.id}`, pollStart)) say(formatStuck("botjob", r, club(r.orgId), pollStart));
    });
    // Only after this poll's rows are printed.
    state = advance(state, pollStart, OVERLAP_MS);
    saveCursor();
    if (dbDown) say("NOTE db reachable again");
    dbDown = false;
  } catch (e) {
    say(`WATCH_ERR db ${String(e.message).slice(0, 160)}`);
    dbDown = true;
    dropClient();
  }
}

/** Was anything queued for this phone since the DM (BotJob / PlatformJob, phone index)? */
async function queuedFor(phone, sinceIso) {
  return readOnly(async (c) => {
    const r = await c.query(
      `SELECT (SELECT count(*) FROM "BotJob" WHERE phone = $1 AND "createdAt" >= $2)
            + (SELECT count(*) FROM "PlatformJob" WHERE phone = $1 AND "createdAt" >= $2) AS n`,
      [phone, sinceIso],
    );
    return Number(r.rows[0].n) > 0;
  });
}

// ── Pi log stream ───────────────────────────────────────────────────────
const tracker = new PiTracker({ printOut: flag("--dm-out") });
const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) (.*)$/;
let backoffMs = 5_000;
let lostOnce = false;

function startStream() {
  // Always the last 2000 lines of each file; StreamResume skips, per file,
  // what was already seen, so a drop loses nothing it can still reach.
  resume.restart();
  const ssh = spawn("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30", PI_HOST, `tail -n 2000 -F ${PI_FILES} 2>/dev/null`], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  let buf = "";
  let ended = false;
  // Up for 10 s counts as connected (a quiet log sends nothing to prove it).
  const upTimer = setTimeout(() => {
    backoffMs = 5_000;
    if (lostOnce) say("NOTE pi stream reconnected");
  }, 10_000);
  const retry = (why) => {
    if (ended) return;
    ended = true;
    clearTimeout(upTimer);
    lostOnce = true;
    say(`NOTE pi stream lost (${why}); reconnecting in ${Math.round(backoffMs / 1000)}s`);
    setTimeout(startStream, backoffMs);
    backoffMs = Math.min(backoffMs * 2, 120_000);
  };
  ssh.on("error", (e) => retry(`ssh error: ${e.message}`));
  ssh.on("close", (code) => retry(`ssh exit ${code}`));
  ssh.stdout.setEncoding("utf8");
  ssh.stdout.on("data", (chunk) => {
    buf += chunk.replace(/\u0000/g, "");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const raw = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      const m = STAMP.exec(raw);
      const r = resume.line(raw, m ? m[1] : null);
      if (r.gap) say(`NOTE pi log gap: ${r.gap}`);
      if (!r.accept || !m) continue;
      const ev = parseLine({ at: m[1], text: m[2], headline: true });
      if (!ev) continue;
      for (const line of tracker.feed(ev, Date.now())) say(line);
    }
  });
}

async function checkDueDms() {
  for (const dm of tracker.due(Date.now())) {
    if (silentByDesign(dm)) continue;
    let queued = false;
    if (dm.phone && !noDb) {
      try {
        queued = await queuedFor(dm.phone, dm.at);
      } catch (e) {
        say(`WATCH_ERR db ${String(e.message).slice(0, 160)}`);
        dropClient();
      }
    }
    if (!queued) say(formatNoReply(dm));
  }
}

// ── main ────────────────────────────────────────────────────────────────
if (!noDb) {
  await pollDb();
  if (once) {
    dropClient();
    process.exit(0);
  }
}
say(`NOTE watching: ${noDb ? "no db" : `db every ${everyMs / 1000}s from ${state.from}`}${noPi ? "" : ", pi log live"}`);
if (!noPi) {
  startStream();
  setInterval(() => void checkDueDms(), 10_000);
  // With no DB poll to write it, the Pi position is saved here.
  if (noDb) setInterval(saveCursor, 30_000);
}
if (!noDb) {
  for (;;) {
    await new Promise((r) => setTimeout(r, everyMs));
    await pollDb();
  }
}
