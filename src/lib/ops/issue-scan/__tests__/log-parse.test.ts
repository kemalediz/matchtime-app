import { describe, expect, it } from "vitest";
import { errorShape, lidOfJid, parseLine, parseLog, phoneOfJid, stampLines } from "../log-parse";

// Fake ids throughout; the shapes are the bot's own format strings.
const T = "2026-12-12T21:01:51.482Z";

describe("stampLines", () => {
  it("carries the last stamp onto continuation lines and strips NULs", () => {
    const raw = ["\u0000\u0000before any stamp", `${T} first`, "    at stack frame", "", "2026-12-12T21:02:00.000Z second"].join("\n");
    const out = stampLines(raw);
    expect(out).toEqual([
      { at: T, text: "first", headline: true },
      { at: T, text: "    at stack frame", headline: false },
      { at: "2026-12-12T21:02:00.000Z", text: "second", headline: true },
    ]);
  });
});

describe("parseLine", () => {
  const p = (text: string) => parseLine({ at: T, text, headline: true });

  it("reads an inbound @lid DM headline with an alt phone and a spaced name", () => {
    expect(
      p("[baileys][msg] upsert=notify chat=111111111111111@lid id=3AAAAAAAAAAAAAAAAAAA age=0s group=false fromMe=false sender=111111111111111@lid phone=447700900111(alt) name=Adam Test type=image bodyLen=28 media=true mentions=0"),
    ).toEqual({
      kind: "wa-msg",
      at: T,
      upsert: "notify",
      chat: "111111111111111@lid",
      id: "3AAAAAAAAAAAAAAAAAAA",
      group: false,
      fromMe: false,
      phone: "447700900111",
      name: "Adam Test",
      type: "image",
      bodyLen: 28,
    });
  });

  it("reads an outbound DM append with phone=? and name=?", () => {
    const e = p("[baileys][msg] upsert=append chat=447700900111@s.whatsapp.net id=3EB0AAAA age=1s group=false fromMe=true sender=447700900111@c.us phone=? name=? type=chat bodyLen=316 media=false mentions=0");
    expect(e).toMatchObject({ kind: "wa-msg", upsert: "append", fromMe: true, phone: null, name: null, bodyLen: 316 });
  });

  it("reads the T600 encrypted-edit skip with type, target and targetFromMe", () => {
    expect(
      p("[baileys][msg] upsert=notify chat=111111111111111@lid id=3A76AAAA age=1s skipped: secretEncryptedMessage (secretEncType=MESSAGE_EDIT) is not a type this bot reads target=3A11BBBB targetFromMe=false"),
    ).toEqual({ kind: "unreadable-edit", at: T, chat: "111111111111111@lid", id: "3A76AAAA", encType: "MESSAGE_EDIT", target: "3A11BBBB", targetFromMe: "false" });
  });

  it("reads the older encrypted-edit skip with no type or target", () => {
    expect(p("[baileys][msg] upsert=notify chat=1@lid id=X1 age=0s skipped: secretEncryptedMessage is not a type this bot reads")).toMatchObject({
      kind: "unreadable-edit",
      encType: null,
      target: null,
    });
  });

  it("does not read a delete handed up as a change as a new message", () => {
    expect(p("[baileys][msg] upsert=notify chat=111@lid id=ACA4 age=0s a delete for everyone of AC54 group=false fromMe=false adminUnknown=false handed up as a change")).toBeNull();
  });

  it("keeps other skips apart", () => {
    expect(p("[baileys][msg] upsert=append chat=1-2@g.us id=X age=1s skipped: a system notice (stub type 24)")).toMatchObject({ kind: "skipped", reason: "a system notice (stub type 24)" });
  });

  it("reads the DM path lines", () => {
    expect(p("[dm] resolved from=111@lid phone=447700900111 name=Adam Test")).toEqual({ kind: "dm-resolved", at: T, from: "111@lid", phone: "447700900111", name: "Adam Test" });
    expect(p("[dm] forwarded reply from=111@lid authorName=Adam Test lid=111 alt=phone")).toEqual({ kind: "dm-forwarded", at: T, from: "111@lid", name: "Adam Test", lid: "111" });
    expect(p("[dm] forwarded reply from=447700900222@c.us authorName=?")).toEqual({ kind: "dm-forwarded", at: T, from: "447700900222@c.us", name: null, lid: null });
    expect(p("[dm] nudged non-text reply from=111@lid type=image")).toEqual({ kind: "dm-nudged", at: T, from: "111@lid", type: "image" });
    expect(p("dm-reply forward failed: TypeError: fetch failed")).toEqual({ kind: "dm-forward-failed", at: T });
  });

  it("reads platform DMs, watchdog, process start, disconnects, rate limit, send rejections", () => {
    expect(p("[platform] DM cmjobaaaa (pool-reply) sent")).toEqual({ kind: "platform-dm", at: T, jobId: "cmjobaaaa", purpose: "pool-reply", ok: true });
    expect(p("[platform] DM cmjobbbbb (otp) FAILED, reported as failed:")).toMatchObject({ kind: "platform-dm", ok: false });
    expect(p("[watchdog] no inbound message for 1201s on an open connection; logging only (it takes 2 failed probes to restart)")).toEqual({ kind: "watchdog-silent", at: T, seconds: 1201 });
    expect(p("[watchdog] connection=open lastInbound=981s ago probe=ok (groupMetadata, message lock free) 300s ago")).toBeNull();
    expect(p("CRITICAL: [watchdog] two probes failed. Shutting down")).toMatchObject({ kind: "watchdog-critical" });
    expect(p("[watchdog] health probe failed (1 in a row): timeout")).toMatchObject({ kind: "watchdog-probe-failed" });
    expect(p("MatchTime WhatsApp Bot starting...")).toEqual({ kind: "process-start", at: T });
    expect(p("WhatsApp bot is ready!")).toBeNull();
    expect(p("Client disconnected: connection closed (status 428), reconnecting in 1000ms (attempt 1)")).toEqual({ kind: "disconnect", at: T, status: "428" });
    expect(p("Client disconnected: connection closed (status 503, stream error stream:error), reconnecting in 1000ms (attempt 1)")).toMatchObject({ status: "503" });
    expect(p("[rate-limit] DM botjob-cmaaaa held, 9s until next DM allowed")).toEqual({ kind: "rate-held", at: T, key: "botjob-cmaaaa" });
    expect(p('[baileys warn] smax-invalid (479): stanza rejected by server — likely stale device session {"msgId":"3EB0AAAA"}')).toEqual({ kind: "send-rejected", at: T, code: "479", msgId: "3EB0AAAA" });
  });

  it("ignores noise and continuation lines, keeps other errors as a short shape", () => {
    expect(p("[libsignal] Closing session (details suppressed)")).toBeNull();
    expect(p("[baileys] connection closed (status 428), reconnecting in 1000ms (attempt 1)")).toBeNull();
    expect(p("[smart] flush 1-2@g.us: buffer empty (seen=0 buffered=0 reactFailures=0 flushFailures=0 dropped=0)")).toBeNull();
    expect(parseLine({ at: T, text: "    at async getDuePosts (api.ts:176:15) Error", headline: false })).toBeNull();
    expect(p("[FNF] scheduler tick failed: TypeError: fetch failed")).toEqual({ kind: "error", at: T, text: "[FNF] scheduler tick failed: TypeError: fetch failed" });
  });

  it("masks long ids and numbers in error shapes", () => {
    expect(errorShape("send to 447700900111 failed id=3EB0AAAAAAAAAAAAAAAAAAAA")).toBe("send to <n> failed id=<id>");
  });
});

describe("parseLog and JIDs", () => {
  it("parses a whole chunk", () => {
    const raw = `${T} [dm] resolved from=1@lid phone=4477 name=A\n${T} [smart] flush x: sent 1, 1/1 actionable\n`;
    expect(parseLog(raw).map((e) => e.kind)).toEqual(["dm-resolved"]);
  });
  it("reads phones and lids from JIDs", () => {
    expect(phoneOfJid("447700900111@s.whatsapp.net")).toBe("447700900111");
    expect(phoneOfJid("447700900111@c.us")).toBe("447700900111");
    expect(phoneOfJid("111@lid")).toBeNull();
    expect(lidOfJid("111@lid")).toBe("111");
    expect(lidOfJid("1-2@g.us")).toBeNull();
  });
});
