import { describe, it, expect } from "vitest";
import { decideOnClose, streamErrorTagOf, MAX_RECONNECT_FAILURES, MAX_RECONNECT_DELAY_MS } from "./connection.js";

describe("decideOnClose", () => {
  it("exits on loggedOut (401) and names what the operator must do", () => {
    const d = decideOnClose(401, 0);
    expect(d.action).toBe("exit");
    expect(d.action === "exit" && d.reason).toMatch(/re-pair/i);
    expect(d.action === "exit" && d.reason).toMatch(/401/);
  });

  it("exits on connectionReplaced (440): a second process is on this session", () => {
    // A duplicate bot is the 2026-07-19 flood. Reconnecting would fight it.
    const d = decideOnClose(440, 0);
    expect(d.action).toBe("exit");
    expect(d.action === "exit" && d.reason).toMatch(/another process|duplicate/i);
  });

  it.each([403, 411, 500])("exits on the fatal status %i", (status) => {
    expect(decideOnClose(status, 0).action).toBe("exit");
  });

  // 2026-12-04 to 06 on the Pi: 30 exits, ~50 min apart. Each was WhatsApp
  // closing the stream with <stream:error><ack class="status" type="media"
  // id=.../></stream:error>. Baileys has no code for an `ack` reason, so it
  // falls back to 500 (badSession). The session was fine: every restart
  // reconnected on the same auth folder within seconds.
  it("reconnects on a 500 that is really a stream:error with an ack reason", () => {
    expect(decideOnClose(500, 0, { streamErrorTag: "ack" })).toEqual({ action: "reconnect", delayMs: 1000 });
    expect(decideOnClose(500, 2, { streamErrorTag: "ack" })).toEqual({ action: "reconnect", delayMs: 4000 });
  });

  it("still exits on a 500 with no stream-error reason, or an unknown one", () => {
    expect(decideOnClose(500, 0, {}).action).toBe("exit");
    expect(decideOnClose(500, 0, { streamErrorTag: "something-else" }).action).toBe("exit");
  });

  it("still exits once ack stream errors pile up past the failure limit", () => {
    const d = decideOnClose(500, MAX_RECONNECT_FAILURES, { streamErrorTag: "ack" });
    expect(d.action).toBe("exit");
    expect(d.action === "exit" && d.reason).toMatch(new RegExp(String(MAX_RECONNECT_FAILURES)));
  });

  it("never suggests deleting the session, on any status", () => {
    for (const s of [401, 403, 411, 440, 500, 503, 408, 428, 515, undefined]) {
      const d = decideOnClose(s, 0);
      if (d.action === "exit") expect(d.reason).not.toMatch(/delete|rm -rf|wipe/i);
    }
  });

  it("reconnects IMMEDIATELY on restartRequired (515), which is normal after pairing", () => {
    expect(decideOnClose(515, 0)).toEqual({ action: "reconnect", delayMs: 0 });
    // Still immediate a few failures in: 515 is not a failure signal.
    expect(decideOnClose(515, 3)).toEqual({ action: "reconnect", delayMs: 0 });
  });

  it("backs off exponentially on a transient close", () => {
    expect(decideOnClose(428, 0)).toEqual({ action: "reconnect", delayMs: 1000 });
    expect(decideOnClose(428, 1)).toEqual({ action: "reconnect", delayMs: 2000 });
    expect(decideOnClose(408, 3)).toEqual({ action: "reconnect", delayMs: 8000 });
  });

  it("caps the backoff so a long outage does not become an hour of silence", () => {
    const d = decideOnClose(503, 9);
    expect(d).toEqual({ action: "reconnect", delayMs: MAX_RECONNECT_DELAY_MS });
  });

  it("reconnects on an unknown or missing status rather than giving up", () => {
    expect(decideOnClose(undefined, 0).action).toBe("reconnect");
    expect(decideOnClose(9999, 0).action).toBe("reconnect");
  });

  it("exits once the failures pile up, so systemd restarts instead of flapping", () => {
    const d = decideOnClose(408, MAX_RECONNECT_FAILURES);
    expect(d.action).toBe("exit");
    expect(d.action === "exit" && d.reason).toMatch(new RegExp(String(MAX_RECONNECT_FAILURES)));
  });

  it("lets a fatal status win over the failure count, for the clearer message", () => {
    const d = decideOnClose(401, MAX_RECONNECT_FAILURES + 5);
    expect(d.action === "exit" && d.reason).toMatch(/re-pair/i);
  });
});

describe("streamErrorTagOf", () => {
  it("reads the <stream:error> child's tag off the error Baileys closes with", () => {
    // socket.js (CB:stream:error): new Boom(`Stream Errored (${reason})`, { data: reasonNode })
    const err = Object.assign(new Error("Stream Errored (ack)"), {
      output: { statusCode: 500 },
      data: { tag: "ack", attrs: { class: "status", type: "media", id: "3A2C80244A8B47098DF83DCA4CF2197C" } },
    });
    expect(streamErrorTagOf(err)).toBe("ack");
  });

  it("is undefined for any other close", () => {
    expect(streamErrorTagOf(undefined)).toBeUndefined();
    expect(streamErrorTagOf(null)).toBeUndefined();
    expect(streamErrorTagOf("Stream Errored (ack)")).toBeUndefined();
    expect(streamErrorTagOf(new Error("Connection Closed"))).toBeUndefined();
    expect(streamErrorTagOf(Object.assign(new Error("Connection Closed"), { data: { tag: "ack" } }))).toBeUndefined();
    expect(streamErrorTagOf(new Error("Stream Errored (unknown)"))).toBeUndefined();
    expect(streamErrorTagOf(Object.assign(new Error("Stream Errored (x)"), { data: { tag: 7 } }))).toBeUndefined();
  });
});
