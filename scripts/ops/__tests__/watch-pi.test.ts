import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs ops script, no types
import { formatNoReply, PiTracker, silentByDesign, StreamResume } from "../watch-pi.mjs";
import { parseLine } from "../../../src/lib/ops/issue-scan/log-parse";

const AT = "2026-12-14T09:47:27.000Z";
const feed = (t: InstanceType<typeof PiTracker>, text: string, at: string, now: number) => t.feed(parseLine({ at, text, headline: true })!, now);
const dmLine = (chat: string, id: string, extra = "phone=447700900111 name=A type=chat bodyLen=40") =>
  `[baileys][msg] upsert=notify chat=${chat} id=${id} age=0s group=false fromMe=false sender=${chat} ${extra} media=false mentions=0`;

describe("PiTracker review fixes", () => {
  it("a second DM from the same chat does not reset the first DM's deadline", () => {
    const t = new PiTracker();
    feed(t, dmLine("4477@s.whatsapp.net", "D1"), AT, 0);
    feed(t, dmLine("4477@s.whatsapp.net", "D2"), AT, 100_000);
    const due = t.due(120_000);
    expect(due.map((d: { msgId: string }) => d.msgId)).toEqual(["D1"]);
    expect(t.due(220_000).map((d: { msgId: string }) => d.msgId)).toEqual(["D2"]);
  });

  it("one reply clears every pending DM of that person", () => {
    const t = new PiTracker();
    feed(t, dmLine("4477@s.whatsapp.net", "D1"), AT, 0);
    feed(t, dmLine("4477@s.whatsapp.net", "D2"), AT, 1000);
    feed(t, "[baileys][msg] upsert=append chat=447700900111@s.whatsapp.net id=O1 age=0s group=false fromMe=true sender=x phone=? name=? type=chat bodyLen=9 media=false mentions=0", AT, 2000);
    expect(t.due(999_999)).toEqual([]);
  });

  it("prunes old error shapes so the dedupe map stays small", () => {
    const t = new PiTracker();
    feed(t, "[A] tick failed: x", AT, 0);
    feed(t, "[B] tick failed: y", AT, 1000);
    feed(t, "[C] tick failed: z", AT, 11 * 60_000);
    expect([...t.errSeen.keys()]).toEqual(["[C] tick failed: z"]);
  });
});

describe("silentByDesign and DM_NO_REPLY", () => {
  it("exempts short texts, stickers, reactions and server-ignored senders", () => {
    expect(silentByDesign({ type: "chat", bodyLen: 2 })).toBe("very short (2 chars)");
    expect(silentByDesign({ type: "sticker", bodyLen: 0 })).toBe("a sticker");
    expect(silentByDesign({ type: "reaction", bodyLen: 0 })).toBe("a reaction");
    expect(silentByDesign({ type: "chat", bodyLen: 30, serverIgnored: "unknown-sender" })).toBe("server: unknown-sender");
    expect(silentByDesign({ type: "image", bodyLen: 28 })).toBeNull();
    expect(silentByDesign({ type: "chat", bodyLen: 30 })).toBeNull();
  });
  it("says when a LID-only sender's queued replies could not be checked", () => {
    expect(formatNoReply({ at: AT, name: "B", phone: null, lid: "222", type: "chat", bodyLen: 30, msgId: "L1", forwarded: true })).toBe(
      "DM_NO_REPLY 14/12 09:47:27 B no-phone lid=222 type=chat len=30 id=L1 (nothing sent or queued to them within 120s; no phone known, so queued replies were not checked)",
    );
  });
});

describe("StreamResume", () => {
  const S = (n: number) => `2026-12-14T10:00:0${n}.000Z`;
  it("keeps a stamp per file, so the error log is not dropped behind bot.log", () => {
    const r = new StreamResume({}, S(0));
    expect(r.line("==> /home/x/matchtime-bot/bot.log <==", null)).toEqual({ header: "bot.log" });
    expect(r.line(`${S(5)} a`, S(5)).accept).toBe(true);
    r.line("==> /home/x/matchtime-bot/bot.err.log <==", null);
    expect(r.line(`${S(3)} err`, S(3)).accept).toBe(true); // older than bot.log's last, still new for err.log
    expect(r.toJSON().last).toEqual({ "bot.log": S(5), "bot.err.log": S(3) });
  });

  it("on a replay skips older lines and same-stamp lines already seen, but not a new line at that stamp", () => {
    const r = new StreamResume({}, S(0));
    r.line("==> /p/bot.log <==", null);
    r.line(`${S(4)} one`, S(4));
    r.line(`${S(5)} two`, S(5));
    const saved = JSON.parse(JSON.stringify(r));
    const again = new StreamResume(saved, S(9));
    again.line("==> /p/bot.log <==", null);
    expect(again.line(`${S(4)} one`, S(4)).accept).toBe(false);
    expect(again.line(`${S(5)} two`, S(5)).accept).toBe(false);
    expect(again.line(`${S(5)} three`, S(5)).accept).toBe(true);
    expect(again.line(`${S(6)} four`, S(6)).accept).toBe(true);
  });

  it("names a gap when the backlog starts after the last line seen", () => {
    const r = new StreamResume({ last: { "bot.log": S(1) } }, S(0));
    r.line("==> /p/bot.log <==", null);
    const first = r.line(`${S(7)} x`, S(7));
    expect(first.accept).toBe(true);
    expect(first.gap).toMatch(/bot\.log: the backlog starts at .* after the last line seen/);
    expect(r.line(`${S(8)} y`, S(8)).gap).toBeNull();
  });

  it("skips lines before the start for a file with nothing saved", () => {
    const r = new StreamResume({}, S(5));
    r.line("==> /p/bot.log <==", null);
    expect(r.line(`${S(4)} old`, S(4)).accept).toBe(false);
  });
});
