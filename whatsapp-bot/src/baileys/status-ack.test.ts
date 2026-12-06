/**
 * The `<status>` ack shim, against a fake socket, plus the facts about
 * Baileys 7.0.0-rc14 that make it necessary (read from node_modules, so an
 * upgrade that changes them fails here instead of on the Pi).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { BinaryNode } from "baileys";
import { installStatusAck, STATUS_STANZA_EVENT, type StatusAckSocket } from "./status-ack.js";
// Pure (no imports of its own): the very function sendMessageAck uses.
import { buildAckStanza } from "baileys/lib/Utils/stanza-ack.js";

type Node = { tag: string; attrs: Record<string, string>; content?: unknown };

function fakeSocket(ack: (node: Node) => Promise<void>) {
  const listeners = new Map<string, Array<(arg: unknown) => void>>();
  const acked: Node[] = [];
  const sock: StatusAckSocket = {
    ws: {
      on(event: string, listener: (node: BinaryNode) => void) {
        const list = listeners.get(event) ?? [];
        list.push(listener as (arg: unknown) => void);
        listeners.set(event, list);
      },
    },
    sendMessageAck: (node) => {
      acked.push(node as Node);
      return ack(node as Node);
    },
  };
  const emit = (event: string, arg: unknown) => {
    for (const l of listeners.get(event) ?? []) l(arg);
  };
  return { sock, emit, acked, listeners };
}

// The stanza id WhatsApp kept re-sending on 5 to 6 Dec 2026.
const statusNode: Node = {
  tag: "status",
  attrs: { id: "3A2C80244A8B47098DF83DCA4CF2197C", from: "status@broadcast", type: "media" },
};

const flush = () => new Promise((r) => setImmediate(r));

describe("installStatusAck", () => {
  it("listens for the CB:status frame event", () => {
    const t = fakeSocket(async () => {});
    installStatusAck(t.sock);
    expect(STATUS_STANZA_EVENT).toBe("CB:status");
    expect(t.listeners.get("CB:status")).toHaveLength(1);
  });

  it("acks every <status> stanza with the node itself, so the ack carries class=status", async () => {
    const t = fakeSocket(async () => {});
    installStatusAck(t.sock);
    t.emit("CB:status", statusNode);
    t.emit("CB:status", { ...statusNode, attrs: { ...statusNode.attrs, id: "3A02C091353C4DCBAE13F86B4A6DDC62" } });
    await flush();
    expect(t.acked.map((n) => n.attrs.id)).toEqual([
      "3A2C80244A8B47098DF83DCA4CF2197C",
      "3A02C091353C4DCBAE13F86B4A6DDC62",
    ]);
    expect(t.acked[0]).toBe(statusNode);
  });

  it("never throws when the ack fails, and logs the failure once, not per stanza", async () => {
    const errors: string[] = [];
    const t = fakeSocket(async () => {
      throw new Error("Connection Closed");
    });
    installStatusAck(t.sock, { error: (l) => errors.push(l) });
    expect(() => t.emit("CB:status", statusNode)).not.toThrow();
    expect(() => t.emit("CB:status", statusNode)).not.toThrow();
    await flush();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/status/);
    expect(errors[0]).toMatch(/Connection Closed/);
  });

  it("survives an ack that throws synchronously", async () => {
    const errors: string[] = [];
    const t = fakeSocket(() => {
      throw new Error("boom");
    });
    installStatusAck(t.sock, { error: (l) => errors.push(l) });
    expect(() => t.emit("CB:status", statusNode)).not.toThrow();
    await flush();
    expect(errors).toHaveLength(1);
  });

  it("ignores anything that is not a binary node", async () => {
    const t = fakeSocket(async () => {});
    installStatusAck(t.sock);
    t.emit("CB:status", undefined);
    t.emit("CB:status", { tag: "message", attrs: { id: "x" } });
    await flush();
    expect(t.acked).toEqual([]);
  });
});

describe("why the shim exists: Baileys 7.0.0-rc14 facts", () => {
  const require = createRequire(import.meta.url);
  const lib = join(dirname(require.resolve("baileys/package.json")), "lib");
  const read = (rel: string) => readFileSync(join(lib, rel), "utf8");

  it("is the version the shim was written against", () => {
    // Upstream fixed this in 7.0.1 (WhiskeySockets/Baileys PR #2958, a
    // CB:status handler of its own). On an upgrade, re-check the next test
    // and drop the shim rather than ack twice.
    expect(JSON.parse(read("../package.json")).version).toBe("7.0.0-rc14");
  });

  it("has no CB:status handler of its own, so nobody else acks <status>", () => {
    for (const f of ["Socket/socket.js", "Socket/messages-recv.js", "Socket/messages-send.js", "Socket/chats.js"]) {
      expect(read(f)).not.toMatch(/CB:status/);
    }
  });

  it("emits CB:<tag> for every binary frame, which is what makes CB:status fire", () => {
    const socket = read("Socket/socket.js");
    expect(socket).toMatch(/const l0 = frame\.tag;/);
    expect(socket).toMatch(/ws\.emit\(`\$\{DEF_CALLBACK_PREFIX\}\$\{l0\}`, frame\)/);
    expect(read("Defaults/index.js")).toMatch(/DEF_CALLBACK_PREFIX = 'CB:'/);
  });

  it("builds the ack WhatsApp asked for: class=status, type=media, same id", () => {
    const ack = buildAckStanza(statusNode, undefined, "447575534985:14@s.whatsapp.net");
    expect(ack).toEqual({
      tag: "ack",
      attrs: {
        id: "3A2C80244A8B47098DF83DCA4CF2197C",
        to: "status@broadcast",
        class: "status",
        type: "media",
      },
    });
  });

  it("exposes sendMessageAck on the socket, built from buildAckStanza", () => {
    const recv = read("Socket/messages-recv.js");
    expect(recv).toMatch(/const stanza = buildAckStanza\(node, errorCode, authState\.creds\.me\.id\);/);
    expect(recv).toMatch(/^\s+sendMessageAck,$/m);
  });
});
