/**
 * The driver's half of the inbound watchdog (incident 8 Dec 2026), and the
 * timeouts on the serial inbound chain: one stuck message must never hold
 * up every message behind it.
 */
import { describe, expect, it } from "vitest";
import { proto, type WAMessage } from "baileys";
import type { InboundMessage } from "../driver.js";
import { FakeSocket, manualScheduler } from "../baileys/fake-socket.js";
import { createBaileysConnection } from "../baileys/lifecycle.js";
import { createSessionLedger } from "../baileys/session-ledger.js";
import { makeBaileysDriver, type BaileysDriverDeps } from "./baileys.js";

const GROUP = "120363000000000000@g.us";
const OTHER_GROUP = "120363000000000999@g.us";
const PLAYER_PN = "447700900123@s.whatsapp.net";
const PLAYER_LID = "158055467598020@lid";

const tick = () => new Promise((r) => setImmediate(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(extra: Partial<BaileysDriverDeps> = {}) {
  const sockets: FakeSocket[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  const watch = { opened: 0, closed: 0, inbound: 0 };
  const connection = createBaileysConnection<FakeSocket>({
    makeSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    pairPhone: "",
    ledger: createSessionLedger({ load: () => null, save: () => {} }),
    printQr: () => {},
    schedule: manualScheduler().schedule,
    exit: () => {},
    log: (l) => void logs.push(l),
    error: (l) => void errors.push(l),
  });
  const driver = makeBaileysDriver({
    connection: connection as never,
    watchdog: {
      opened: () => void watch.opened++,
      closed: () => void watch.closed++,
      noteInbound: () => void watch.inbound++,
      summary: () => "[watchdog] summary",
    },
    log: (l) => void logs.push(l),
    error: (l) => void errors.push(l),
    ...extra,
  });
  const sock = () => sockets[sockets.length - 1];
  return { driver, sock, logs, errors, watch };
}

async function started(extra?: Partial<BaileysDriverDeps>) {
  const t = setup(extra);
  await t.driver.start();
  t.sock().open();
  return t;
}

function wa(message: Record<string, unknown>, key: Partial<proto.IMessageKey> = {}): WAMessage {
  return {
    key: { remoteJid: GROUP, fromMe: false, id: "3EB0C0FFEE", participant: PLAYER_PN, ...key },
    message: proto.Message.fromObject(message),
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: "Sam",
  } as WAMessage;
}

function collect(driver: ReturnType<typeof setup>["driver"]) {
  const got: InboundMessage[] = [];
  driver.onMessage((m) => void got.push(m));
  return got;
}

describe("the watchdog hooks", () => {
  it("is told about every open and close", async () => {
    const t = await started();
    expect(t.watch.opened).toBe(1);
    t.sock().closeWith(428);
    expect(t.watch.closed).toBe(1);
  });

  it("notes inbound at the very top of messages.upsert, even for a message that is then skipped", async () => {
    const t = await started();
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "x" }, { remoteJid: "status@broadcast" })], type: "notify" });
    expect(t.watch.inbound).toBe(1); // synchronously, before the chain runs
    t.sock().emit("messages.upsert", { messages: [], type: "notify" });
    expect(t.watch.inbound).toBe(1); // an empty batch is not inbound traffic
  });

  it("never counts our own sends (fromMe, the 'append' echo) as inbound", async () => {
    const t = await started();
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "sent by us" }, { fromMe: true })], type: "append" });
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "sent by us" }, { fromMe: true, id: "B2" })], type: "notify" });
    expect(t.watch.inbound).toBe(0);
    // A batch with one real inbound message among our own still counts.
    t.sock().emit("messages.upsert", {
      messages: [wa({ conversation: "ours" }, { fromMe: true, id: "B3" }), wa({ conversation: "in" }, { id: "B4" })],
      type: "notify",
    });
    expect(t.watch.inbound).toBe(1);
  });

  it("our own send never makes its group the probe's target", async () => {
    const t = await started();
    const s = t.sock();
    s.groups[GROUP] = { id: GROUP, subject: "G", participants: [] } as never;
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "in" })], type: "notify" });
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "x" }, { fromMe: true, remoteJid: OTHER_GROUP, id: "E1" })], type: "append" });
    await tick();
    await t.driver.healthProbe();
    expect(s.metadataCalls.at(-1)).toBe(GROUP);
  });

  it("healthLine is the watchdog's summary", async () => {
    const t = await started();
    expect(t.driver.healthLine?.()).toBe("[watchdog] summary");
  });
});

describe("the health probe", () => {
  it("reads the roster of the group the last message came from, and passes through Baileys' message lock", async () => {
    const t = await started();
    const s = t.sock();
    s.groups[OTHER_GROUP] = { id: OTHER_GROUP, subject: "Other", participants: [] } as never;
    let locked = 0;
    (s as unknown as { messageMutex: unknown }).messageMutex = {
      mutex: async <T>(fn: () => Promise<T>) => {
        locked++;
        return fn();
      },
    };
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "in" }, { remoteJid: OTHER_GROUP })], type: "notify" });
    await tick();
    const label = await t.driver.healthProbe();
    expect(s.metadataCalls).toContain(OTHER_GROUP);
    expect(locked).toBe(1);
    expect(label).toMatch(/groupMetadata/);
  });

  it("fails when the server refuses or the lock is wedged", async () => {
    const t = await started();
    const s = t.sock();
    s.groups[GROUP] = { id: GROUP, subject: "G", participants: [] } as never;
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "in" })], type: "notify" });
    await tick();
    s.groupError = new Error("rate-overlimit");
    await expect(t.driver.healthProbe()).rejects.toThrow(/rate-overlimit/);

    s.groupError = null;
    let resolved = false;
    (s as unknown as { messageMutex: unknown }).messageMutex = { mutex: () => new Promise(() => {}) };
    void t.driver.healthProbe().then(() => (resolved = true));
    await sleep(20);
    expect(resolved).toBe(false); // the watchdog's 30s timeout turns this into a failure
  });

  it("with no group known yet, pings the server instead", async () => {
    const t = await started();
    const s = t.sock() as unknown as { query: (n: unknown) => Promise<unknown> };
    const queries: unknown[] = [];
    s.query = async (n) => {
      queries.push(n);
      return { tag: "iq", attrs: { type: "result" } };
    };
    await expect(t.driver.healthProbe()).resolves.toMatch(/ping/);
    expect(queries).toHaveLength(1);
    // Baileys' own keepalive: S_WHATSAPP_NET is "@s.whatsapp.net", with the @.
    expect(queries[0]).toEqual({
      tag: "iq",
      attrs: { to: "@s.whatsapp.net", type: "get", xmlns: "w:p" },
      content: [{ tag: "ping", attrs: {} }],
    });
  });

  it("fails with no open socket", async () => {
    const t = setup();
    await t.driver.start();
    await expect(t.driver.healthProbe()).rejects.toThrow(/not connected|no open socket/);
  });
});

describe("sends in flight", () => {
  it("are listed with their start time until they settle", async () => {
    const t = await started();
    const s = t.sock();
    let release: () => void = () => {};
    const real = s.sendMessage.bind(s);
    s.sendMessage = (async (...a: Parameters<typeof real>) => {
      await new Promise<void>((r) => (release = r));
      return real(...a);
    }) as typeof s.sendMessage;
    const before = Date.now();
    const p = t.driver.sendText(GROUP, "hi");
    await tick();
    const pending = t.driver.pendingSendStarts();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toBeGreaterThanOrEqual(before);
    release();
    await p;
    expect(t.driver.pendingSendStarts()).toEqual([]);
  });

  it("a failed send is no longer in flight", async () => {
    const t = await started();
    t.sock().sendMessage = (async () => {
      throw new Error("nope");
    }) as never;
    await expect(t.driver.sendText(GROUP, "hi")).rejects.toThrow(/nope/);
    expect(t.driver.pendingSendStarts()).toEqual([]);
  });
});

describe("timeouts on the serial inbound chain", () => {
  function hangLidStore(s: FakeSocket) {
    s.signalRepository.lidMapping.getPNForLID = () => new Promise<string | null>(() => {});
  }

  it("a LID lookup that never answers times out, and the message is handed up under its LID", async () => {
    const t = await started({ inboundTimeouts: { lidLookupMs: 20, perMessageMs: 5_000, pollVoteMs: 5_000 } });
    hangLidStore(t.sock());
    const got = collect(t.driver);
    t.sock().emit("messages.upsert", {
      messages: [wa({ conversation: "in" }, { participant: PLAYER_LID, id: "L1" })],
      type: "notify",
    });
    await sleep(80);
    expect(got).toHaveLength(1);
    expect(t.errors.join("\n")).toMatch(/timed out/);
  });

  it("one stuck message is abandoned after the per-message timeout, and the next one still arrives", async () => {
    const t = await started({ inboundTimeouts: { lidLookupMs: 60_000, perMessageMs: 30, pollVoteMs: 60_000 } });
    hangLidStore(t.sock());
    const got = collect(t.driver);
    t.sock().emit("messages.upsert", {
      messages: [wa({ conversation: "stuck" }, { participant: PLAYER_LID, id: "S1" })],
      type: "notify",
    });
    t.sock().emit("messages.upsert", { messages: [wa({ conversation: "in" }, { id: "OK2" })], type: "notify" });
    await sleep(120);
    expect(got.map((m) => (m as { id?: { _serialized?: string } }).id?._serialized)).toEqual([expect.stringContaining("OK2")]);
    expect(t.errors.join("\n")).toMatch(/\[baileys\]\[msg\] S1 .*timed out after 30ms.*moving on/);
  });
});

describe("driver.close, the shutdown's last step", () => {
  it("flushes the contacts writer (flushState)", async () => {
    let flushed = 0;
    const t = await started({ flushState: () => void flushed++ });
    await t.driver.close();
    expect(flushed).toBeGreaterThanOrEqual(1);
  });
});

describe("the watchdog's exit store", () => {
  it("round-trips the last exit and its count, and reads a missing or garbled file as none", async () => {
    const { mkdtempSync, writeFileSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { watchdogExitStore } = await import("./baileys.js");
    const dir = mkdtempSync(join(tmpdir(), "mt-watchdog-"));
    const path = join(dir, ".watchdog-last-exit.json");
    const store = watchdogExitStore(path);
    expect(store.load()).toBeNull();
    store.save({ atMs: 1_765_214_000_000, count: 2 });
    expect(store.load()).toEqual({ atMs: 1_765_214_000_000, count: 2 });
    expect(JSON.parse(readFileSync(path, "utf8")).atIso).toMatch(/^20\d\d-/);
    writeFileSync(path, "not json");
    expect(store.load()).toBeNull();
    writeFileSync(path, JSON.stringify({ atMs: "soon", count: 1 }));
    expect(store.load()).toBeNull();
    // The first version's file (no count) reads as one exit.
    writeFileSync(path, JSON.stringify({ atMs: 5 }));
    expect(store.load()).toEqual({ atMs: 5, count: 1 });
  });
});

describe("the real driver wires the watchdog", () => {
  it("builds it in createBaileysDriver, with an off switch, and hands it to the driver", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./baileys.ts", import.meta.url), "utf8");
    const real = src.slice(src.indexOf("export function createBaileysDriver"));
    expect(real).toMatch(/createInboundWatchdog\(/);
    expect(real).toMatch(/env\.MT_WATCHDOG === "0"/);
    expect(real).toMatch(/makeBaileysDriver\(\{\s*connection,\s*watchdog,/);
    // The graceful shutdown is index.ts's, handed over, never duplicated here.
    expect(real).toMatch(/shutdown: \(\) => runWatchdogShutdown\(\)/);
  });
});
