/**
 * The 7-day store of message keys (T606, `message-secrets.ts`). A fake
 * clock and an in-memory IO: no disk, no timers that really wait.
 */
import { describe, it, expect } from "vitest";
import { createMessageSecretStore, DEFAULT_MESSAGE_SECRET_MAX, MESSAGE_SECRET_MAX_AGE_MS, MESSAGE_SECRET_SAVE_DELAY_MS, startMessageSecretPurgeTimer } from "./message-secrets.js";
import type { JsonIO } from "./json-file.js";

const DAY = 24 * 60 * 60 * 1000;
const GROUP = "120363000000000000@g.us";
const LID = "158055467598020@lid";
const PN = "447700900123@s.whatsapp.net";
const key = (n: number) => new Uint8Array(32).fill(n);

function memIO(initial: unknown = null): JsonIO & { saved: unknown[] } {
  let value = initial;
  const saved: unknown[] = [];
  return {
    saved,
    load: () => value,
    save: (v) => {
      value = JSON.parse(JSON.stringify(v));
      saved.push(value);
    },
  };
}

function setup(opts: { io?: JsonIO & { saved: unknown[] }; max?: number } = {}) {
  let t = 1_765_000_000_000;
  const io = opts.io ?? memIO();
  const pending: Array<() => void> = [];
  const store = createMessageSecretStore({
    io,
    now: () => t,
    ...(opts.max ? { max: opts.max } : {}),
    schedule: (fn) => {
      pending.push(fn);
      return { cancel: () => {} };
    },
  });
  return { store, io, advance: (ms: number) => (t += ms), now: () => t };
}

describe("message secret store", () => {
  it("keeps a message's key by id, with its chat and author spellings, and nothing else", () => {
    const { store, io } = setup();
    store.remember({ id: "3EB0AAAA00000001", chat: GROUP, senders: [LID, PN, LID], secret: key(7) });
    const got = store.get("3EB0AAAA00000001");
    expect(got?.chat).toBe(GROUP);
    expect(got?.senders).toEqual([LID, PN]);
    expect(Buffer.from(got!.secret).equals(Buffer.from(key(7)))).toBe(true);
    expect(store.get("3EB0UNKNOWN00001")).toBeUndefined();
    store.flush();
    const onDisk = JSON.stringify(io.saved.at(-1));
    expect(Object.keys(io.saved.at(-1) as object)).toEqual(["v", "s"]);
    expect(onDisk).toContain(Buffer.from(key(7)).toString("base64"));
  });

  it("an entry older than 7 days is never served, and purge drops it", () => {
    const { store, advance } = setup();
    store.remember({ id: "OLD0000000000001", chat: GROUP, senders: [PN], secret: key(1) });
    advance(3 * DAY);
    store.remember({ id: "NEW0000000000001", chat: GROUP, senders: [PN], secret: key(2) });
    advance(4 * DAY + 1);
    expect(store.get("OLD0000000000001")).toBeUndefined();
    expect(store.get("NEW0000000000001")).toBeDefined();
    expect(store.size()).toBe(2);
    expect(store.purge()).toBe(1);
    expect(store.size()).toBe(1);
  });

  it("purges by itself as messages arrive, at most once an hour", () => {
    const { store, advance } = setup();
    store.remember({ id: "OLD0000000000001", chat: GROUP, senders: [PN], secret: key(1) });
    advance(MESSAGE_SECRET_MAX_AGE_MS + 2 * 60 * 60 * 1000);
    store.remember({ id: "NEW0000000000001", chat: GROUP, senders: [PN], secret: key(2) });
    expect(store.size()).toBe(1);
  });

  it("purges on load, and reads back what it saved", () => {
    const first = setup();
    first.store.remember({ id: "OLD0000000000001", chat: GROUP, senders: [PN], secret: key(1) });
    first.advance(6 * DAY);
    first.store.remember({ id: "NEW0000000000001", chat: GROUP, senders: [LID, PN], secret: key(2) });
    first.store.flush();
    const saved = first.io.saved.at(-1);
    let t = first.now() + 2 * DAY;
    const io = memIO(saved);
    const again = createMessageSecretStore({ io, now: () => t, schedule: () => ({ cancel: () => {} }) });
    expect(again.size()).toBe(1);
    expect(again.get("NEW0000000000001")?.senders).toEqual([LID, PN]);
    expect(Buffer.from(again.get("NEW0000000000001")!.secret).equals(Buffer.from(key(2)))).toBe(true);
    again.flush();
    expect(JSON.stringify(io.saved.at(-1))).not.toContain("OLD0000000000001");
    t += 0;
  });

  it("a corrupt or missing file is an empty store, never a crash", () => {
    for (const bad of [null, "nonsense", { s: "x" }, { s: [[1, 2, 3]] }, { s: [["", GROUP, [], "AA==", 1]] }]) {
      const { store } = setup({ io: memIO(bad) });
      expect(store.size()).toBe(0);
    }
  });

  it("bounded: the oldest goes first past the cap", () => {
    const { store } = setup({ max: 2 });
    store.remember({ id: "A000000000000001", chat: GROUP, senders: [PN], secret: key(1) });
    store.remember({ id: "B000000000000001", chat: GROUP, senders: [PN], secret: key(2) });
    store.remember({ id: "C000000000000001", chat: GROUP, senders: [PN], secret: key(3) });
    expect(store.get("A000000000000001")).toBeUndefined();
    expect(store.size()).toBe(2);
  });

  it("writes are coalesced: many messages, one save, on flush", () => {
    const { store, io } = setup();
    for (let i = 0; i < 50; i++) store.remember({ id: `ID${String(i).padStart(14, "0")}`, chat: GROUP, senders: [PN], secret: key(i + 1) });
    expect(io.saved).toHaveLength(0);
    store.flush();
    expect(io.saved).toHaveLength(1);
  });

  it("a failed save logs a line that names no key", () => {
    const errors: string[] = [];
    const store = createMessageSecretStore({
      io: { load: () => null, save: () => { throw new Error("disk full " + Buffer.from(key(9)).toString("base64")); } },
      schedule: () => ({ cancel: () => {} }),
      error: (l) => errors.push(l),
    });
    store.remember({ id: "A000000000000001", chat: GROUP, senders: [PN], secret: key(9) });
    store.flush();
    expect(errors).toHaveLength(1);
    expect(errors[0]).not.toContain(Buffer.from(key(9)).toString("base64"));
  });

  it("keeps the FIRST copy of an id: a later message under the same id from another chat or author never replaces it", () => {
    const { store } = setup();
    store.remember({ id: "A000000000000001", chat: GROUP, senders: [PN], secret: key(1) });
    store.remember({ id: "A000000000000001", chat: "120363000000000999@g.us", senders: ["447700900999@s.whatsapp.net"], secret: key(2) });
    store.remember({ id: "A000000000000001", chat: GROUP, senders: [PN], secret: key(3) });
    expect(store.get("A000000000000001")?.chat).toBe(GROUP);
    expect(Buffer.from(store.get("A000000000000001")!.secret).equals(Buffer.from(key(1)))).toBe(true);
  });

  it("an expired entry under the same id is replaced", () => {
    const { store, advance } = setup();
    store.remember({ id: "A000000000000001", chat: GROUP, senders: [PN], secret: key(1) });
    advance(MESSAGE_SECRET_MAX_AGE_MS + 1);
    store.remember({ id: "A000000000000001", chat: GROUP, senders: [PN], secret: key(2) });
    expect(Buffer.from(store.get("A000000000000001")!.secret).equals(Buffer.from(key(2)))).toBe(true);
  });

  it("sized from the Pi's measured volume, written at most every 5 minutes", () => {
    expect(DEFAULT_MESSAGE_SECRET_MAX).toBe(5_000);
    expect(MESSAGE_SECRET_SAVE_DELAY_MS).toBe(5 * 60_000);
  });
});

describe("the purge timer", () => {
  it("purges hourly with no messages arriving, unref'd, and stops", () => {
    const { store, advance } = setup();
    store.remember({ id: "OLD0000000000001", chat: GROUP, senders: [PN], secret: key(1) });
    let tickFn: (() => void) | null = null;
    let every = 0;
    let unrefd = false;
    let cleared = false;
    const stop = startMessageSecretPurgeTimer(store, {
      setInterval: (fn, ms) => {
        tickFn = fn;
        every = ms;
        return { unref: () => (unrefd = true) };
      },
      clearInterval: () => (cleared = true),
    });
    expect(every).toBe(60 * 60 * 1000);
    expect(unrefd).toBe(true);
    advance(MESSAGE_SECRET_MAX_AGE_MS + 1);
    tickFn!();
    expect(store.size()).toBe(0);
    stop();
    expect(cleared).toBe(true);
  });
});
