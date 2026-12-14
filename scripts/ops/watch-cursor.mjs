// The persistent cursor for watch-line.mjs (T604; the HomeTenant
// scripts/ops/watch-cursor.mjs technique, mirrored for MatchTime).
//
// watch-line runs under a process monitor that may kill and re-arm it, and it
// can die on a network error. With the window start only in memory, a row
// stored between the last poll of one run and the first poll of the next would
// never print. So the window start lives in a file and survives restarts.
//
// The cursor holds:
//   from  the instant the next query reads after (stored-at > from)
//   seen  rows already printed whose time is after `from`, keyed kind:id, so
//         the overlap below never prints a row twice
//
// Each poll reads from `from`, prints only rows not in `seen`, then moves
// `from` to (poll start - OVERLAP_MS). The overlap re-reads the last two
// minutes on every poll, so a row stamped just before the poll start but
// committed just after it (or a small clock difference between the app and
// this machine) is caught on the next poll; `seen` stops a second print.
//
// Pure functions except readCursorText and writeCursorAtomic.

import fs from "node:fs";
import path from "node:path";

/** @typedef {{ from: string, seen: Record<string, string> }} CursorState */

export const DEFAULT_LOOKBACK_MS = 60e3;
export const MAX_LOOKBACK_MS = 2 * 3600e3;
export const OVERLAP_MS = 2 * 60e3;
export const DEFAULT_CURSOR_PATH = ".tmpq/watch-cursor.json";

/** @param {unknown} v @returns {v is string} */
function validIso(v) {
  return typeof v === "string" && Number.isFinite(Date.parse(v));
}

/**
 * The starting state from the cursor file's text (null when there is none).
 * No cursor, or one that does not parse: now - 60 s, nothing seen. A cursor
 * older than 2 hours starts at now - 2 hours, so a stale file never dumps
 * history. One in the future starts at now.
 * @param {string | null} text
 * @param {number} nowMs
 * @param {{ defaultLookbackMs?: number, maxLookbackMs?: number }} [opts]
 * @returns {CursorState}
 */
export function startState(text, nowMs, opts = {}) {
  const lookback = opts.defaultLookbackMs ?? DEFAULT_LOOKBACK_MS;
  const maxBack = opts.maxLookbackMs ?? MAX_LOOKBACK_MS;
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!parsed || !validIso(parsed.from)) {
    return { from: new Date(nowMs - lookback).toISOString(), seen: {} };
  }
  const fromMs = Math.min(nowMs, Math.max(nowMs - maxBack, Date.parse(parsed.from)));
  /** @type {Record<string, string>} */
  const seen = {};
  if (parsed.seen && typeof parsed.seen === "object") {
    for (const [key, at] of Object.entries(parsed.seen)) {
      if (validIso(at) && Date.parse(at) > fromMs) seen[key] = at;
    }
  }
  return { from: new Date(fromMs).toISOString(), seen };
}

/**
 * The rows not printed yet. Each row carries `key` (kind:id) and `at` (ISO).
 * @template {{ key: string, at: string }} R
 * @param {R[]} rows
 * @param {Record<string, string>} seen
 * @returns {R[]}
 */
export function unseen(rows, seen) {
  return rows.filter((r) => !(r.key in seen));
}

/**
 * Record printed rows in `seen`. Returns a new state.
 * @param {CursorState} state
 * @param {{ key: string, at: string }[]} rows
 * @returns {CursorState}
 */
export function markSeen(state, rows) {
  const seen = { ...state.seen };
  for (const r of rows) seen[r.key] = r.at;
  return { ...state, seen };
}

/**
 * After a successful poll that started at pollStartMs: the next query reads
 * after pollStart - OVERLAP_MS; `seen` entries at or before that are dropped
 * because the query can no longer return them. `from` never moves back.
 * @param {CursorState} state
 * @param {number} pollStartMs
 * @param {number} [overlapMs]
 * @returns {CursorState}
 */
export function advance(state, pollStartMs, overlapMs = OVERLAP_MS) {
  const fromMs = Math.max(Date.parse(state.from), pollStartMs - overlapMs);
  /** @type {Record<string, string>} */
  const seen = {};
  for (const [key, at] of Object.entries(state.seen)) {
    if (Date.parse(at) > fromMs) seen[key] = at;
  }
  return { from: new Date(fromMs).toISOString(), seen };
}

/**
 * The smallest Prisma cuid (v1) an id created at or after `ms` can have:
 * "c" + the creation time in base 36, 8 characters. Lets a query on a table
 * with no createdAt index read only new rows through the primary key
 * (`id > floor`). Checked on prod 14 Dec 2026: every SentNotification id of
 * the last 30 days decodes to its createdAt (0 to 3.5 s later), so no row
 * stored after `ms` sorts below the floor. NOT safe for BotJob or
 * PlatformJob: scripts there create hand-made ids ("cancpool...").
 * @param {number} ms
 * @returns {string}
 */
export function cuidFloor(ms) {
  return "c" + Math.max(0, Math.floor(ms)).toString(36).padStart(8, "0");
}

/**
 * The cursor file's text, or null when it does not exist or cannot be read.
 * @param {string} file
 * @returns {string | null}
 */
export function readCursorText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * Write the cursor atomically: a temp file beside it, then a rename over it.
 * @param {string} file
 * @param {CursorState & { pi?: unknown }} state
 */
export function writeCursorAtomic(file, state) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  // `pi` (watch-line's Pi stream position) rides along when given.
  fs.writeFileSync(tmp, JSON.stringify({ from: state.from, seen: state.seen, ...(state.pi ? { pi: state.pi } : {}) }));
  fs.renameSync(tmp, file);
}
