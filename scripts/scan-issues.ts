/**
 * READ-ONLY issue scanner (T604). Run every 30 minutes, 08:00 to 22:00, by
 * the main session to spot problems in MatchTime's conversations before
 * Kemal does. It prints a compact digest: ISSUES, NOTES, one summary line.
 *
 *   npx tsx --env-file=.env scripts/scan-issues.ts [--since <ISO>] [--state <path>]
 *        [--json] [--reply-min 10] [--no-pi] [--no-vercel] [--no-db] [--no-save]
 *
 * Window: since the last run (state file, default .tmpq/scan-issues-state.json),
 * capped at 6 hours; first run = last 60 minutes; --since overrides.
 *
 * Sources, all read-only:
 *  1. the Pi's bot.log + bot.err.log over ssh, only lines inside the window;
 *  2. prod Postgres in ONE `BEGIN READ ONLY` transaction with a LOCAL
 *     statement timeout (never a session SET, never a write; always
 *     ROLLBACK), small queries on indexed columns, no LIKE on BotJob or
 *     SentNotification, message words never selected out of the database;
 *  3. Vercel production runtime errors (the plan keeps ~12h of them).
 *
 * The rules live in src/lib/ops/issue-scan (unit tested); this file is I/O.
 * It never sends, queues, restarts or deploys anything. Exit code 0 unless
 * the scanner itself breaks.
 */
// Must run before pg loads: the process runs in UTC.
import "./ops/tz-utc.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
// @ts-expect-error plain .mjs, no types
import { useUtcTimestamps } from "./ops/pg-utc.mjs";
import { correlateDms, extractInboundDms, extractLogReplies, type ReplyEvidence, type ServerHint } from "../src/lib/ops/issue-scan/dm-correlate";
import {
  dedupeReported,
  groupMessageFindings,
  hqFindings,
  isTestOrg,
  jobFindings,
  matchFindings,
  poolFindings,
  type BotJobRow,
  type GroupMessageRow,
  type HqMessageRow,
  type MatchRow,
  type PlatformJobRow,
  type PoolAskRow,
  type PoolOfferRow,
} from "../src/lib/ops/issue-scan/db-findings";
import { digestJson, formatDigest } from "../src/lib/ops/issue-scan/digest";
import { dmFindings, logFindings } from "../src/lib/ops/issue-scan/log-findings";
import { inRange, parseLog, type LogEvent } from "../src/lib/ops/issue-scan/log-parse";
import type { Finding, SourceStatus } from "../src/lib/ops/issue-scan/types";
import { parseVercelJsonLines, vercelFindings, dmReplyHints, type VercelLog } from "../src/lib/ops/issue-scan/vercel";
import { computeWindow, dmJudgeRange, nextState, parseState } from "../src/lib/ops/issue-scan/window";

const PI_HOST = "davidediz@matchtime-pi.tail1437f5.ts.net";
const PI_DIR = "~/matchtime-bot";
const BOT_LOG_TAIL_BYTES = 16_000_000;
const ERR_LOG_TAIL_BYTES = 4_000_000;
const VERCEL_RETENTION_MS = 11.5 * 60 * 60 * 1000;
/** Group and HQ messages are judged this long after they land, once their outcome is written. */
const SETTLE_MS = 3 * 60 * 1000;
// Prisma's timestamps are UTC without a zone: read and write them as UTC.
useUtcTimestamps(pg);

// ── arguments ───────────────────────────────────────────────────────────
function argValue(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}
const flag = (name: string) => process.argv.includes(name);

const asJson = flag("--json");
const statePath = argValue("--state") ?? ".tmpq/scan-issues-state.json";
const replyMin = Number(argValue("--reply-min") ?? "10");
const replyWindowMs = replyMin * 60_000;

// ── 1. Pi logs ──────────────────────────────────────────────────────────
function remoteFilter(file: string, bytes: number, fromIso: string): string {
  // Lines without a stamp inherit the last stamp above them; the first
  // stamp in the chunk is printed so a too-short tail is visible.
  return (
    `tail -c ${bytes} ${PI_DIR}/${file} | tr -d '\\000' | ` +
    `awk -v s='${fromIso}' '/^20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T/{ts=substr($0,1,24); if(first=="") first=ts} ts>=s {print} END{print "#FIRSTSTAMP " first}'`
  );
}

function readPi(fromIso: string): { out: string; err: string; status: SourceStatus } {
  const sep = "#=====SCAN-ISSUES-SPLIT=====";
  const cmd = `${remoteFilter("bot.log", BOT_LOG_TAIL_BYTES, fromIso)}; echo '${sep}'; ${remoteFilter("bot.err.log", ERR_LOG_TAIL_BYTES, fromIso)}`;
  const r = spawnSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", PI_HOST, cmd], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    timeout: 90_000,
  });
  if (r.status !== 0 || r.error) {
    return { out: "", err: "", status: { name: "pi-log", ok: false, detail: (r.error?.message ?? r.stderr ?? `exit ${r.status}`).trim().slice(0, 120) } };
  }
  const [out, err = ""] = r.stdout.split(sep);
  const first = (s: string) => /#FIRSTSTAMP (\S*)/.exec(s)?.[1] ?? "";
  const truncated = [first(out), first(err)].some((f) => f && f > fromIso);
  const lines = (s: string) => s.split("\n").filter((l) => l && !l.startsWith("#FIRSTSTAMP")).length;
  return {
    out,
    err,
    status: {
      name: "pi-log",
      ok: true,
      detail: `${lines(out)} bot.log + ${lines(err)} err.log lines${truncated ? `; TAIL TOO SHORT, earliest stamp ${first(out)}` : ""}`,
    },
  };
}

// ── 2. Database ─────────────────────────────────────────────────────────
interface DbResult {
  findings: Finding[];
  replies: ReplyEvidence[];
  status: SourceStatus;
}

async function readDb(window: { from: Date; to: Date }, judge: { from: Date; to: Date }, dmPhones: string[], now: Date): Promise<DbResult> {
  if (!process.env.DATABASE_URL) return { findings: [], replies: [], status: { name: "db", ok: false, detail: "no DATABASE_URL" } };
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000, query_timeout: 20_000 });
  // Messages still being worked on are judged next run (their outcome may
  // not be written yet): this run covers [from - 3m, to - 3m).
  const settled = dmJudgeRange(window, SETTLE_MS);
  const findings: Finding[] = [];
  const replies: ReplyEvidence[] = [];
  let queries = 0;
  const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => {
    queries++;
    return (await client.query(sql, params)).rows as T[];
  };
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d === null || d === undefined ? null : String(d));
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '15s'");

    const orgs = await q<{ id: string; name: string }>(`SELECT id, name FROM "Organisation"`);
    const real = orgs.filter((o) => !isTestOrg(o.name));
    const realIds = real.map((o) => o.id);
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));

    // a) reply evidence for the DMs being judged: queued jobs for the phone.
    if (dmPhones.length > 0) {
      const bj = await q<{ id: string; phone: string; createdAt: Date }>(
        `SELECT id, phone, "createdAt" FROM "BotJob" WHERE phone = ANY($1) AND "createdAt" >= $2 AND "createdAt" <= $3`,
        [dmPhones, judge.from, window.to],
      );
      for (const r of bj) replies.push({ at: iso(r.createdAt)!, phone: r.phone, lid: null, source: "botjob", ref: r.id });
      const pj = await q<{ id: string; phone: string; createdAt: Date }>(
        `SELECT id, phone, "createdAt" FROM "PlatformJob" WHERE phone = ANY($1) AND "createdAt" >= $2 AND "createdAt" <= $3`,
        [dmPhones, judge.from, window.to],
      );
      for (const r of pj) replies.push({ at: iso(r.createdAt)!, phone: r.phone, lid: null, source: "platformjob", ref: r.id });
    }

    // b) + c) group messages: tagged with no action, errors, degradations.
    // The body is only tested in SQL; its words never come back. A REAL tag
    // is the Pi's rewrite of a bot mention to exactly "@Match Time"
    // (whatsapp-bot/src/mentions.ts BOT_MENTION_TEXT); a typed "@MatchTime"
    // is not one.
    const gm = await q<{
      waMessageId: string;
      orgId: string;
      groupId: string;
      authorName: string | null;
      authorPhone: string | null;
      handledBy: string;
      intent: string | null;
      action: string | null;
      createdAt: Date;
      tagged: boolean | null;
      rdeg: unknown;
      edeg: unknown;
    }>(
      `SELECT "waMessageId", "orgId", "groupId", "authorName", "authorPhone", "handledBy", intent, action, "createdAt",
              (position('@Match Time' in body) > 0) AS tagged,
              "pipelineTrace"::jsonb -> 'router' -> 'degradations' AS rdeg,
              jsonb_path_query_array("pipelineTrace"::jsonb, '$.extractions[*].degradations[*]') AS edeg
         FROM "AnalyzedMessage"
        WHERE "orgId" = ANY($1) AND "createdAt" >= $2 AND "createdAt" < $3`,
      [realIds, settled.from, settled.to],
    );
    const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))) : []);
    findings.push(
      ...groupMessageFindings(
        gm.map(
          (r): GroupMessageRow => ({
            waMessageId: r.waMessageId,
            orgName: orgName.get(r.orgId) ?? r.orgId,
            groupId: r.groupId,
            authorName: r.authorName,
            authorPhone: r.authorPhone,
            handledBy: r.handledBy,
            intent: r.intent,
            action: r.action,
            createdAt: iso(r.createdAt)!,
            tagged: r.tagged === true,
            degradations: [...strArr(r.rdeg), ...strArr(r.edeg)],
          }),
        ),
      ),
    );

    const hq = await q<{ waMessageId: string; orgId: string; senderName: string | null; hqOutcome: string | null; createdAt: Date; tagged: boolean | null }>(
      `SELECT a."waMessageId", a."orgId", u.name AS "senderName", a."hqOutcome", a."createdAt", (position('@Match Time' in a.text) > 0) AS tagged
         FROM "AdminGroupMessage" a LEFT JOIN "User" u ON u.id = a."senderUserId"
        WHERE a."orgId" = ANY($1) AND a."createdAt" >= $2 AND a."createdAt" < $3 AND a."fromMatchTime" = false`,
      [realIds, settled.from, settled.to],
    );
    findings.push(
      ...hqFindings(
        hq.map((r): HqMessageRow => ({ waMessageId: r.waMessageId, orgName: orgName.get(r.orgId) ?? r.orgId, senderName: r.senderName, hqOutcome: r.hqOutcome, createdAt: iso(r.createdAt)!, tagged: r.tagged === true })),
      ),
    );

    // d) jobs: failed in the window, or pending past due.
    const pj = await q<PlatformJobRow & { sendAfter: Date | null; createdAt: Date; failedAt: Date | null }>(
      `SELECT id, kind, purpose, phone, status, "sendAfter", "createdAt", "failedAt", "failReason" FROM "PlatformJob"
        WHERE (status = 'failed' AND "failedAt" >= $1)
           OR (status IN ('queued', 'claimed') AND COALESCE("sendAfter", "createdAt") > now() - interval '2 days')`,
      [window.from],
    );
    const bj = await q<{
      id: string;
      orgId: string;
      kind: string;
      phone: string | null;
      sendAfter: Date | null;
      createdAt: Date;
      billingStatus: string;
      whatsappBotEnabled: boolean;
      approvedAt: Date | null;
    }>(
      `SELECT b.id, b."orgId", b.kind, b.phone, b."sendAfter", b."createdAt", o."billingStatus", o."whatsappBotEnabled", o."approvedAt"
         FROM "BotJob" b JOIN "Organisation" o ON o.id = b."orgId"
        WHERE b."orgId" = ANY($1) AND b."sentAt" IS NULL
          AND COALESCE(b."sendAfter", b."createdAt") BETWEEN $2 AND $3`,
      [realIds, new Date(now.getTime() - 3 * 24 * 3600_000), new Date(now.getTime() - 10 * 60_000)],
    );
    findings.push(
      ...jobFindings(
        pj.map((r) => ({ ...r, sendAfter: iso(r.sendAfter), createdAt: iso(r.createdAt)!, failedAt: iso(r.failedAt) })),
        bj.map(
          (r): BotJobRow => ({
            id: r.id,
            orgName: orgName.get(r.orgId) ?? r.orgId,
            kind: r.kind,
            phone: r.phone,
            sendAfter: iso(r.sendAfter),
            createdAt: iso(r.createdAt)!,
            orgPaused: r.billingStatus === "paused",
            orgMuted: !r.whatsappBotEnabled,
            // Approximates newClubDmCap (club-decision-rules.ts): approved
            // through self-join within 28 days, exemptions aside.
            orgNewClubDmCap: !!r.approvedAt && now.getTime() - r.approvedAt.getTime() < 28 * 24 * 3600_000,
          }),
        ),
        now,
        window,
      ),
    );

    // e) pool asks and offers.
    const asks = await q<{ id: string; orgId: string; matchId: string; matchDate: Date; status: string; createdAt: Date; offers: string }>(
      `SELECT a.id, a."orgId", a."matchId", m.date AS "matchDate", a.status, a."createdAt",
              (SELECT count(*) FROM "PoolOffer" o WHERE o."poolAskId" = a.id) AS offers
         FROM "PoolAsk" a JOIN "Match" m ON m.id = a."matchId"
        WHERE a.status = 'open' AND a."orgId" = ANY($1)`,
      [realIds],
    );
    const offers = await q<{ id: string; orgId: string; userId: string; poolAskId: string; sentAt: Date | null; expiresAt: Date; outcome: string | null; createdAt: Date }>(
      `SELECT id, "orgId", "userId", "poolAskId", "sentAt", "expiresAt", outcome, "createdAt" FROM "PoolOffer"
        WHERE outcome IS NULL AND "staffTest" = false AND "orgId" = ANY($1) AND "createdAt" >= $2`,
      [realIds, new Date(now.getTime() - 14 * 24 * 3600_000)],
    );
    findings.push(
      ...poolFindings(
        asks.map((r): PoolAskRow => ({ id: r.id, orgName: orgName.get(r.orgId) ?? r.orgId, matchId: r.matchId, matchDate: iso(r.matchDate)!, status: r.status, createdAt: iso(r.createdAt)!, offers: Number(r.offers) })),
        offers.map((r): PoolOfferRow => ({ id: r.id, orgName: orgName.get(r.orgId) ?? r.orgId, userId: r.userId, poolAskId: r.poolAskId, sentAt: iso(r.sentAt), expiresAt: iso(r.expiresAt)!, outcome: r.outcome, createdAt: iso(r.createdAt)! })),
        now,
      ),
    );

    // f) data sanity on live matches: the last 2 days and the next 8.
    const matches = await q<{ id: string; orgId: string; activityName: string; date: Date; status: string; maxPlayers: number; confirmed: string; dupUsers: string[] | null; sameDayTwins: string }>(
      `SELECT m.id, a."orgId", a.name AS "activityName", m.date, m.status::text AS status, m."maxPlayers",
              (SELECT count(*) FROM "Attendance" t WHERE t."matchId" = m.id AND t.status = 'CONFIRMED') AS confirmed,
              (SELECT array_agg(d."userId") FROM (SELECT "userId" FROM "Attendance" t WHERE t."matchId" = m.id GROUP BY "userId" HAVING count(*) > 1) d) AS "dupUsers",
              (SELECT count(*) FROM "Match" m2 WHERE m2."activityId" = m."activityId" AND m2.id <> m.id
                  AND m2.status IN ('UPCOMING', 'TEAMS_GENERATED', 'TEAMS_PUBLISHED')
                  AND (m2.date AT TIME ZONE 'Europe/London')::date = (m.date AT TIME ZONE 'Europe/London')::date) AS "sameDayTwins"
         FROM "Match" m JOIN "Activity" a ON a.id = m."activityId"
        WHERE a."orgId" = ANY($1) AND m.date BETWEEN $2 AND $3
          AND m.status IN ('UPCOMING', 'TEAMS_GENERATED', 'TEAMS_PUBLISHED') AND m."isHistorical" = false`,
      [realIds, new Date(now.getTime() - 2 * 24 * 3600_000), new Date(now.getTime() + 8 * 24 * 3600_000)],
    );
    findings.push(
      ...matchFindings(
        matches.map((r): MatchRow => ({
          id: r.id,
          orgName: orgName.get(r.orgId) ?? r.orgId,
          activityName: r.activityName,
          date: iso(r.date)!,
          status: r.status,
          maxPlayers: r.maxPlayers,
          confirmed: Number(r.confirmed),
          dupUsers: r.dupUsers ?? [],
          sameDayTwins: Number(r.sameDayTwins),
        })),
        now,
      ),
    );

    return {
      findings,
      replies,
      status: { name: "db", ok: true, detail: `${queries} read-only queries; ${gm.length} group msgs, ${hq.length} HQ msgs, ${matches.length} live matches, ${real.length} clubs` },
    };
  } catch (err) {
    return { findings, replies, status: { name: "db", ok: false, detail: (err as Error).message.slice(0, 160) } };
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}

// ── 3. Vercel ───────────────────────────────────────────────────────────
function findVercelProject(): { projectId: string; orgId: string } | null {
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const p = path.join(dir, ".vercel", "project.json");
    if (existsSync(p)) {
      try {
        const v = JSON.parse(readFileSync(p, "utf8"));
        if (v.projectId && v.orgId) return { projectId: v.projectId, orgId: v.orgId };
      } catch {
        /* keep looking */
      }
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function vercelQuery(proj: { projectId: string; orgId: string }, since: Date, until: Date, query: string, limit: number) {
  const args = ["logs", "--project", proj.projectId, "--scope", proj.orgId, "-e", "production", "--since", since.toISOString(), "--until", until.toISOString(), "--json", "-n", String(limit), "-q", query];
  // On Windows the CLI is vercel.cmd, which needs a shell; every argument
  // here is an id, an ISO time or a fixed query with no shell characters.
  const opts = { encoding: "utf8" as const, maxBuffer: 64 * 1024 * 1024, timeout: 120_000 };
  const r = process.platform === "win32" ? spawnSync(["vercel", ...args].join(" "), { ...opts, shell: true }) : spawnSync("vercel", args, opts);
  if (r.error) return { logs: [] as VercelLog[], error: r.error.message, hasMore: false };
  const parsed = parseVercelJsonLines(r.stdout ?? "");
  const hasMore = /"hasMore":true/.test(r.stdout ?? "");
  if (r.status !== 0 && !parsed.error) return { logs: parsed.logs, error: `exit ${r.status}: ${(r.stderr ?? "").trim().slice(0, 100)}`, hasMore };
  return { ...parsed, hasMore };
}

function readVercel(window: { from: Date; to: Date }, judge: { from: Date; to: Date }): { findings: Finding[]; hints: ServerHint[]; status: SourceStatus } {
  const proj = findVercelProject();
  if (!proj) return { findings: [], hints: [], status: { name: "vercel", ok: false, detail: "no .vercel/project.json found" } };
  const floor = new Date(window.to.getTime() - VERCEL_RETENTION_MS);
  const since = window.from < floor ? floor : window.from;
  const clipped = since !== window.from;
  const errs = vercelQuery(proj, since, window.to, "level:error", 1000);
  if (errs.error) return { findings: [], hints: [], status: { name: "vercel", ok: false, detail: errs.error.slice(0, 120) } };
  const hintSince = judge.from < floor ? floor : judge.from;
  const dm = vercelQuery(proj, hintSince, window.to, "requestPath:/api/whatsapp/dm-reply", 500);
  return {
    findings: vercelFindings(errs.logs),
    hints: dm.error ? [] : dmReplyHints(dm.logs),
    status: {
      name: "vercel",
      ok: true,
      detail: `${errs.logs.length} error logs${errs.hasMore ? " (more not read)" : ""}${clipped ? `; from ${since.toISOString()} (retention)` : ""}; ${dm.logs.length} dm-reply logs${dm.error ? ` (failed: ${dm.error.slice(0, 60)})` : ""}`,
    },
  };
}

// ── main ────────────────────────────────────────────────────────────────
async function main() {
  const now = new Date();
  const state = existsSync(statePath) ? parseState(readFileSync(statePath, "utf8")) : null;
  const w = computeWindow({ now, since: argValue("--since"), state });
  const window = { from: w.from, to: w.to };
  const judge = dmJudgeRange(window, replyWindowMs);
  const sources: SourceStatus[] = [];
  const findings: Finding[] = [];

  // 1. Pi
  let botEvents: LogEvent[] = [];
  let errEvents: LogEvent[] = [];
  if (!flag("--no-pi")) {
    const pi = readPi(judge.from.toISOString());
    sources.push(pi.status);
    botEvents = parseLog(pi.out);
    errEvents = parseLog(pi.err);
  } else sources.push({ name: "pi-log", ok: false, detail: "skipped (--no-pi)" });

  const dms = extractInboundDms(botEvents).filter((d) => inRange(d.at, judge.from, judge.to));
  const logReplies = extractLogReplies(botEvents);
  const dmPhones = [...new Set(dms.map((d) => d.phone).filter((p): p is string => !!p))];

  // 3. Vercel (before the DM verdicts: it carries dm-reply's own lines)
  let hints: ServerHint[] = [];
  if (!flag("--no-vercel")) {
    const v = readVercel(window, judge);
    sources.push(v.status);
    findings.push(...v.findings);
    hints = v.hints;
  } else sources.push({ name: "vercel", ok: false, detail: "skipped (--no-vercel)" });

  // 2. DB
  let dbReplies: ReplyEvidence[] = [];
  if (!flag("--no-db")) {
    const db = await readDb(window, judge, dmPhones, now);
    sources.push(db.status);
    findings.push(...db.findings);
    dbReplies = db.replies;
  } else sources.push({ name: "db", ok: false, detail: "skipped (--no-db)" });

  // DM verdicts and the rest of the log, each cut to its own range.
  findings.push(...dmFindings(correlateDms(dms, [...logReplies, ...dbReplies], { replyWindowMs }, hints), replyMin));
  const inWindow = (e: LogEvent) => inRange(e.at, window.from, window.to);
  findings.push(...logFindings([...botEvents.filter(inWindow), ...errEvents.filter(inWindow)]));
  sources.push({ name: "dm-judge", ok: true, detail: `${dms.length} inbound DM(s) judged ${judge.from.toISOString()} -> ${judge.to.toISOString()}, reply window ${replyMin}m` });

  // A stall or an open ask lasts: report it once a day, not every run.
  const deduped = dedupeReported(findings, state?.reported ?? {}, now);
  if (asJson) console.log(JSON.stringify(digestJson(deduped.findings, window, sources), null, 2));
  else console.log(formatDigest(deduped.findings, window, sources));

  if (!flag("--no-save")) {
    // The window only moves on when every source read OK (nextState).
    mkdirSync(path.dirname(path.resolve(statePath)), { recursive: true });
    writeFileSync(statePath, JSON.stringify(nextState(state, window, sources, deduped.reported), null, 2));
  }
}

main().catch((err) => {
  console.error("scan-issues failed:", err instanceof Error ? err.stack : err);
  process.exit(1);
});
