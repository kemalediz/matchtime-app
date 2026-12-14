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
//       HQ, both directions      AdminGroupMessage (orgId, createdAt index)
//       outbound                 BotJob once sent (orgId, sentAt index),
//                                PlatformJob (175 rows; see the note below),
//                                SentNotification (primary key range, cuidFloor)
//     plus failed sends and sends unsent 5+ minutes past due.
//  2. The Pi's bot log, streamed over ssh (`tail -F`), because MatchTime stores
//     no inbound DM: DM_IN / DM_OUT per DM, DM_NO_REPLY when nothing was sent
//     or queued to the sender 120 s after their DM, and every send failure,
//     unreadable message, restart and bot error at once.
//
// The cursor (default .tmpq/watch-cursor.json, gitignored) survives restarts:
// nothing missed between runs, nothing printed twice (watch-cursor.mjs). The
// stream resumes after a drop from the last stamp it printed.
//
// Read-only and $0: no model, no send, no queue, no restart, no deploy.
//
// Needs Node 22.18+ (it imports the TypeScript log parser in
// src/lib/ops/issue-scan/log-parse.ts directly, with type stripping).

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { parseLine } from "../../src/lib/ops/issue-scan/log-parse.ts";
import { advance, cuidFloor, DEFAULT_CURSOR_PATH, markSeen, readCursorText, startState, unseen, writeCursorAtomic } from "./watch-cursor.mjs";
import { formatAnalyzed, formatBotJob, formatHq, formatNotification, formatPlatformJob, formatSendFailed, formatStuck } from "./watch-format.mjs";
import { formatNoReply, PiTracker } from "./watch-pi.mjs";

const PI_HOST = "davidediz@matchtime-pi.tail1437f5.ts.net";
const PI_FILES = "~/matchtime-bot/bot.log ~/matchtime-bot/bot.err.log";
const STUCK_MS = 5 * 60_000;

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : dflt;
};
const flag = (name) => process.argv.includes(name);

const everyMs = Math.max(10, Number(arg("--every", "60"))) * 1000;
const cursorFile = arg("--cursor", DEFAULT_CURSOR_PATH);
const once = flag("--once");

// One line per write, so a monitor sees each event the moment it happens.
const say = (line) => process.stdout.write(`${line}\n`);

// ── DB ──────────────────────────────────────────────────────────────────
const pg = createRequire(path.join(process.cwd(), "package.json"))("pg");
let client = null;
async function db() {
  if (!client) {
    if (!process.env.DATABASE_URL) throw new Error("no DATABASE_URL (run with --env-file=.env)");
    const fresh = new pg.Client({ connectionString: process.env.DATABASE_URL });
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
let orgs = { at: 0, ids: [], name: new Map() };
const announcedStuck = new Set();
let state = startState(readCursorText(cursorFile), Date.now());
let dbDown = false;

async function pollDb() {
  const pollStart = Date.now();
  try {
    await readOnly(async (c) => {
      if (pollStart - orgs.at > 3600e3) {
        const r = await c.query(`SELECT id, name FROM "Organisation"`);
        orgs = { at: pollStart, ids: r.rows.map((o) => o.id), name: new Map(r.rows.map((o) => [o.id, o.name])) };
      }
      const club = (id) => orgs.name.get(id) ?? id ?? "-";
      const from = state.from;
      const rows = [];

      const am = await c.query(
        `SELECT id, "orgId", "groupId", "authorName", "authorPhone", body, "handledBy", intent, action, "createdAt", ${iso('"createdAt"')} AS at
           FROM "AnalyzedMessage" WHERE "orgId" = ANY($1) AND "createdAt" > $2 ORDER BY "createdAt", id`,
        [orgs.ids, from],
      );
      for (const r of am.rows) rows.push({ key: `am:${r.id}`, at: r.at, line: formatAnalyzed(r, club(r.orgId)) });

      const hq = await c.query(
        `SELECT a.id, a."orgId", a."fromMatchTime", a.text, a."hqOutcome", a."createdAt", u.name AS "senderName", ${iso('a."createdAt"')} AS at
           FROM "AdminGroupMessage" a LEFT JOIN "User" u ON u.id = a."senderUserId"
          WHERE a."orgId" = ANY($1) AND a."createdAt" > $2 ORDER BY a."createdAt", a.id`,
        [orgs.ids, from],
      );
      for (const r of hq.rows) rows.push({ key: `hq:${r.id}`, at: r.at, line: formatHq(r, club(r.orgId)) });

      // Every text the bot sent, logged on its ACK (dm, group-message,
      // group-reply, admin-group-*). Rows with no text are bookkeeping
      // markers and are skipped. No createdAt index: the primary key range
      // does the work (cuidFloor).
      const sn = await c.query(
        `SELECT s.id, s.kind, s.text, s."createdAt", u.name AS "targetName", u."phoneNumber" AS "targetPhone", a."orgId", ${iso('s."createdAt"')} AS at
           FROM "SentNotification" s
           LEFT JOIN "User" u ON u.id = s."targetUser"
           LEFT JOIN "Match" m ON m.id = s."matchId"
           LEFT JOIN "Activity" a ON a.id = m."activityId"
          WHERE s.id > $1 AND s."createdAt" > $2 AND s.text IS NOT NULL AND s.text <> '' ORDER BY s."createdAt", s.id`,
        [cuidFloor(Date.parse(from)), from],
      );
      const sentTexts = new Set(sn.rows.map((r) => r.text));
      for (const r of sn.rows) rows.push({ key: `sn:${r.id}`, at: r.at, line: formatNotification(r, r.orgId ? club(r.orgId) : null) });

      // Printed when sent: (orgId, sentAt) is indexed, createdAt is not. A
      // BotJob whose text the bot also logged as a SentNotification in this
      // read is that same message, printed once (from the notification).
      const bj = await c.query(
        `SELECT id, "orgId", kind, phone, text, "pollQuestion", "createdAt", "sentAt", ${iso('"sentAt"')} AS at
           FROM "BotJob" WHERE "orgId" = ANY($1) AND "sentAt" > $2 ORDER BY "sentAt", id`,
        [orgs.ids, from],
      );
      for (const r of bj.rows) if (!sentTexts.has(r.text)) rows.push({ key: `bj:${r.id}`, at: r.at, line: formatBotJob(r, club(r.orgId)) });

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

      // Stuck sends, each announced once per process.
      const stuckPj = await c.query(
        `SELECT id, purpose, phone, status, "sendAfter", "createdAt" FROM "PlatformJob"
          WHERE status IN ('queued', 'claimed') AND COALESCE("sendAfter", "createdAt") < now() - interval '5 minutes'`,
      );
      for (const r of stuckPj.rows) {
        if (announcedStuck.has(`pj:${r.id}`)) continue;
        announcedStuck.add(`pj:${r.id}`);
        say(formatStuck("platform", r, null, pollStart));
      }
      const stuckBj = await c.query(
        `SELECT id, "orgId", kind, phone, "sendAfter", "createdAt" FROM "BotJob"
          WHERE "orgId" = ANY($1) AND "sentAt" IS NULL
            AND COALESCE("sendAfter", "createdAt") BETWEEN now() - interval '1 day' AND now() - interval '5 minutes'`,
        [orgs.ids],
      );
      for (const r of stuckBj.rows) {
        if (announcedStuck.has(`bj:${r.id}`)) continue;
        announcedStuck.add(`bj:${r.id}`);
        say(formatStuck("botjob", r, club(r.orgId), pollStart));
      }
    });
    // Only after this poll's rows are printed.
    state = advance(state, pollStart);
    writeCursorAtomic(cursorFile, state);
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
  if (!phone) return false;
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
// Lines stamped before this are not printed: at start, the watcher start;
// after that, the last stamp printed.
let lastStamp = arg("--pi-since", new Date().toISOString());
let backoffMs = 5_000;
let lostOnce = false;

function startStream() {
  // Always the last 2000 lines, minus what is older than lastStamp: the
  // first start prints only what is new, and a drop loses nothing.
  const ssh = spawn("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30", PI_HOST, `tail -n 2000 -F ${PI_FILES} 2>/dev/null`], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  let buf = "";
  // Up for 10 s counts as connected (a quiet log sends nothing to prove it).
  const upTimer = setTimeout(() => {
    backoffMs = 5_000;
    if (lostOnce) say("NOTE pi stream reconnected");
  }, 10_000);
  ssh.stdout.setEncoding("utf8");
  ssh.stdout.on("data", (chunk) => {
    buf += chunk.replace(/\u0000/g, "");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const raw = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      const m = STAMP.exec(raw);
      if (!m) continue;
      if (m[1] < lastStamp) continue;
      lastStamp = m[1];
      const ev = parseLine({ at: m[1], text: m[2], headline: true });
      if (!ev) continue;
      for (const line of tracker.feed(ev, Date.now())) say(line);
    }
  });
  ssh.on("close", (code) => {
    clearTimeout(upTimer);
    lostOnce = true;
    say(`NOTE pi stream lost (ssh exit ${code}); reconnecting in ${Math.round(backoffMs / 1000)}s`);
    setTimeout(startStream, backoffMs);
    backoffMs = Math.min(backoffMs * 2, 120_000);
  });
}

async function checkDueDms() {
  for (const dm of tracker.due(Date.now())) {
    let queued = false;
    try {
      queued = await queuedFor(dm.phone, dm.at);
    } catch (e) {
      say(`WATCH_ERR db ${String(e.message).slice(0, 160)}`);
      dropClient();
    }
    if (!queued) say(formatNoReply(dm));
  }
}

// ── main ────────────────────────────────────────────────────────────────
if (!flag("--no-db")) {
  await pollDb();
  if (once) {
    dropClient();
    process.exit(0);
  }
}
say(`NOTE watching: db every ${everyMs / 1000}s from ${state.from}${flag("--no-pi") ? "" : ", pi log live"}`);
if (!flag("--no-pi")) {
  startStream();
  setInterval(() => void checkDueDms(), 10_000);
}
if (!flag("--no-db")) {
  for (;;) {
    await new Promise((r) => setTimeout(r, everyMs));
    await pollDb();
  }
}
