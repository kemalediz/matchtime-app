/**
 * The technical key of each message a member sent, kept for 7 days, so an
 * edit sent encrypted can be read (14 Dec 2026, T606).
 *
 * WhatsApp can send an edit as `secretEncryptedMessage`: the new content
 * AES-GCM encrypted with a key derived from the ORIGINAL message's
 * `messageContextInfo.messageSecret` (`message-change.ts`). That secret
 * travels once, on the original message, and nowhere else. So every member
 * message that carries one has it kept here, by message id, with its chat
 * and its author's spellings (the key derivation names the author).
 *
 * What is NOT kept: the message's words, its media, anything else. Only
 * `{ id, chat, senders, secret, storedAt }`. On the Pi only, in the
 * Baileys auth folder (0700, never touched by a deploy, outside git), in a
 * 0600 file (`json-file.ts`). Never logged, never sent to the server.
 *
 * Bounded twice: nothing older than `MESSAGE_SECRET_MAX_AGE_MS` (7 days:
 * an edit is allowed within 15 minutes of sending, so a week is ample), and
 * at most `max` entries, oldest out first. Purged on load, and again at
 * most once an hour as messages arrive; an expired entry is never served
 * even between purges.
 *
 * Writes are coalesced (`createDebouncedWriter`), so a busy group does not
 * rewrite the file on every message; `flush()` is called on every close. A
 * crash can lose the last minute's keys, which only means an edit of one of
 * those messages is skipped as it is today.
 */
import { createDebouncedWriter, type DebouncedWriter, type JsonIO } from "./json-file.js";

export const MESSAGE_SECRET_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_MESSAGE_SECRET_MAX = 20_000;
export const MESSAGE_SECRET_SAVE_DELAY_MS = 60_000;
const PURGE_EVERY_MS = 60 * 60 * 1000;

export interface StoredMessageSecret {
  id: string;
  chat: string;
  /** The author's JID spellings (LID and phone), device-free. */
  senders: string[];
  secret: Uint8Array;
  storedAt: number;
}

export interface MessageSecretStore {
  /** Keep one message's key. A second copy of the same id replaces the first. */
  remember(entry: { id: string; chat: string; senders: string[]; secret: Uint8Array }): void;
  /** The key of a message, or undefined when unknown or older than 7 days. */
  get(id: string | null | undefined): StoredMessageSecret | undefined;
  /** Drop everything older than 7 days. Returns how many went. */
  purge(): number;
  size(): number;
  /** Write any pending change now. Called on every close. */
  flush(): void;
}

/** On disk: `{ v: 1, s: [[id, chat, senders, secretB64, storedAt], ...] }`, oldest first. */
type Row = [string, string, string[], string, number];

function isRow(v: unknown): v is Row {
  return (
    Array.isArray(v) &&
    v.length === 5 &&
    typeof v[0] === "string" &&
    v[0].length > 0 &&
    typeof v[1] === "string" &&
    Array.isArray(v[2]) &&
    v[2].every((s) => typeof s === "string") &&
    typeof v[3] === "string" &&
    v[3].length > 0 &&
    typeof v[4] === "number" &&
    Number.isFinite(v[4])
  );
}

export function createMessageSecretStore(opts: {
  io: JsonIO;
  now?: () => number;
  max?: number;
  maxAgeMs?: number;
  saveDelayMs?: number;
  schedule?(fn: () => void, ms: number): { cancel(): void };
  error?(line: string): void;
}): MessageSecretStore {
  const now = opts.now ?? Date.now;
  const max = opts.max ?? DEFAULT_MESSAGE_SECRET_MAX;
  const maxAge = opts.maxAgeMs ?? MESSAGE_SECRET_MAX_AGE_MS;
  const error = opts.error ?? ((l: string) => console.error(l));
  const entries = new Map<string, StoredMessageSecret>();
  let lastPurge = now();

  let raw: unknown = null;
  try {
    raw = opts.io.load();
  } catch {
    raw = null;
  }
  const rows = raw && typeof raw === "object" ? (raw as { s?: unknown }).s : null;
  let droppedOnLoad = false;
  if (Array.isArray(rows)) {
    for (const r of rows) {
      if (!isRow(r) || now() - r[4] > maxAge) {
        droppedOnLoad = true;
        continue;
      }
      const secret = Buffer.from(r[3], "base64");
      if (secret.length === 0) continue;
      entries.set(r[0], { id: r[0], chat: r[1], senders: r[2], secret: new Uint8Array(secret), storedAt: r[4] });
    }
  }

  const writer: DebouncedWriter = createDebouncedWriter(
    () => {
      const s: Row[] = [...entries.values()].map((e) => [e.id, e.chat, e.senders, Buffer.from(e.secret).toString("base64"), e.storedAt]);
      opts.io.save({ v: 1, s });
    },
    {
      delayMs: opts.saveDelayMs ?? MESSAGE_SECRET_SAVE_DELAY_MS,
      ...(opts.schedule ? { schedule: opts.schedule } : {}),
      // The writer's own line names no key: only that the save failed.
      error: () => error("[baileys][secrets] could not save the message key store; recent edits may be unreadable after a restart"),
    },
  );
  if (trim() || droppedOnLoad) writer.markDirty();

  function trim(): boolean {
    let changed = false;
    while (entries.size > max) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
      changed = true;
    }
    return changed;
  }

  function purge(): number {
    lastPurge = now();
    let n = 0;
    for (const [id, e] of entries) {
      if (lastPurge - e.storedAt > maxAge) {
        entries.delete(id);
        n++;
      }
    }
    if (n) writer.markDirty();
    return n;
  }

  return {
    remember({ id, chat, senders, secret }) {
      if (!id || !secret || secret.length === 0) return;
      if (now() - lastPurge >= PURGE_EVERY_MS) purge();
      entries.delete(id);
      entries.set(id, { id, chat, senders: [...new Set(senders.filter(Boolean))], secret: new Uint8Array(secret), storedAt: now() });
      trim();
      writer.markDirty();
    },
    get(id) {
      if (!id) return undefined;
      const e = entries.get(id);
      if (!e || now() - e.storedAt > maxAge) return undefined;
      return e;
    },
    purge,
    size: () => entries.size,
    flush: () => writer.flush(),
  };
}
