import { describe, expect, it } from "vitest";
import { correlateDms, extractInboundDms, extractLogReplies, type ReplyEvidence } from "../dm-correlate";
import { dmFindings } from "../log-findings";
import { parseLog } from "../log-parse";

const MIN = 60_000;
const opts = { replyWindowMs: 10 * MIN };

// The Adam case (12 Dec 2026 21:01 UTC), fake ids: a pool-reply went out at
// 21:00:16 (BEFORE his DM), then his image + caption at 21:01:51 was
// forwarded and nothing went back to him.
const ADAM_LOG = [
  "2026-12-12T21:00:08.595Z [dm] forwarded reply from=111111111111111@lid authorName=Adam Test lid=111111111111111 alt=phone",
  "2026-12-12T21:00:16.806Z [platform] DM cmjob0000000000000001 (pool-reply) sent",
  "2026-12-12T21:00:16.909Z [baileys][msg] upsert=append chat=447700900111@s.whatsapp.net id=3EB0OUT1 age=1s group=false fromMe=true sender=447700900111@c.us phone=? name=? type=chat bodyLen=316 media=false mentions=0",
  "2026-12-12T21:00:16.909Z [msg] from=447700900111@c.us fromMe=true type=chat bodyLen=316 hasMedia=false",
  "2026-12-12T21:01:51.482Z [baileys][msg] upsert=notify chat=111111111111111@lid id=3AD9ADAM age=0s group=false fromMe=false sender=111111111111111@lid phone=447700900111(alt) name=Adam Test type=image bodyLen=28 media=true mentions=0",
  "2026-12-12T21:01:51.482Z [msg] from=111111111111111@lid fromMe=false type=image bodyLen=28 hasMedia=true",
  "2026-12-12T21:01:51.482Z [dm] resolved from=111111111111111@lid phone=447700900111 name=Adam Test",
  "2026-12-12T21:02:02.383Z [dm] forwarded reply from=111111111111111@lid authorName=Adam Test lid=111111111111111 alt=phone",
  "2026-12-12T21:02:17.912Z [baileys][msg] upsert=notify chat=111111111111111@lid id=3A76EDIT age=1s skipped: secretEncryptedMessage (secretEncType=MESSAGE_EDIT) is not a type this bot reads target=3AD9ADAM targetFromMe=false",
].join("\n");

describe("extractInboundDms", () => {
  it("builds the Adam DM from headline + resolved + forwarded", () => {
    const dms = extractInboundDms(parseLog(ADAM_LOG));
    expect(dms).toEqual([
      {
        at: "2026-12-12T21:01:51.482Z",
        chat: "111111111111111@lid",
        msgId: "3AD9ADAM",
        phone: "447700900111",
        lid: "111111111111111",
        name: "Adam Test",
        type: "image",
        bodyLen: 28,
        forwarded: true,
        forwardFailed: false,
        nudged: false,
      },
    ]);
  });

  it("ignores group messages, our own sends and status broadcasts", () => {
    const raw = [
      "2026-12-12T10:00:00.000Z [baileys][msg] upsert=notify chat=4477-1600@g.us id=G1 age=0s group=true fromMe=false sender=4477@c.us phone=4477 name=X type=chat bodyLen=5 media=false mentions=0",
      "2026-12-12T10:00:01.000Z [baileys][msg] upsert=notify chat=status@broadcast id=S1 age=0s group=false fromMe=false sender=4477@c.us phone=4477 name=X type=image bodyLen=0 media=true mentions=0",
      "2026-12-12T10:00:02.000Z [baileys][msg] upsert=append chat=4477@s.whatsapp.net id=O1 age=0s group=false fromMe=true sender=4477@c.us phone=? name=? type=chat bodyLen=9 media=false mentions=0",
    ].join("\n");
    expect(extractInboundDms(parseLog(raw))).toEqual([]);
  });
});

describe("correlateDms", () => {
  it("flags the Adam case: the only reply came BEFORE his DM", () => {
    const events = parseLog(ADAM_LOG);
    const v = correlateDms(extractInboundDms(events), extractLogReplies(events), opts);
    expect(v.map((x) => x.kind)).toEqual(["unanswered"]);
    const f = dmFindings(v, 10);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "issue", code: "unanswered-dm", evidence: ["3AD9ADAM"] });
    expect(f[0].what).toContain("Adam Test 447700900111 lid 111111111111111 type=image bodyLen=28");
  });

  it("counts a log send to the alt phone within the window as answered", () => {
    const events = parseLog(
      ADAM_LOG +
        "\n2026-12-12T21:03:00.000Z [baileys][msg] upsert=append chat=447700900111@s.whatsapp.net id=3EB0OUT2 age=1s group=false fromMe=true sender=447700900111@c.us phone=? name=? type=chat bodyLen=80 media=false mentions=0",
    );
    const v = correlateDms(extractInboundDms(events), extractLogReplies(events), opts);
    expect(v[0]).toMatchObject({ kind: "answered" });
  });

  it("counts a BotJob queued for the phone as answered, and a late one as not", () => {
    const dms = extractInboundDms(parseLog(ADAM_LOG));
    const queued: ReplyEvidence = { at: "2026-12-12T21:05:00.000Z", phone: "447700900111", lid: null, source: "botjob", ref: "cmbj1" };
    expect(correlateDms(dms, [queued], opts)[0].kind).toBe("answered");
    const late: ReplyEvidence = { ...queued, at: "2026-12-12T21:30:00.000Z" };
    expect(correlateDms(dms, [late], opts)[0].kind).toBe("unanswered");
    const otherPerson: ReplyEvidence = { ...queued, phone: "447700900999" };
    expect(correlateDms(dms, [otherPerson], opts)[0].kind).toBe("unanswered");
  });

  it("matches a reply by lid when no phone is known", () => {
    const raw = [
      "2026-12-12T09:00:00.000Z [baileys][msg] upsert=notify chat=222@lid id=L1 age=0s group=false fromMe=false sender=222@lid phone=? name=Bo type=chat bodyLen=40 media=false mentions=0",
      "2026-12-12T09:00:01.000Z [dm] resolved from=222@lid phone=? name=Bo",
      "2026-12-12T09:00:02.000Z [dm] forwarded reply from=222@lid authorName=Bo lid=222",
      "2026-12-12T09:00:30.000Z [baileys][msg] upsert=append chat=222@lid id=O9 age=0s group=false fromMe=true sender=222@lid phone=? name=? type=chat bodyLen=50 media=false mentions=0",
    ].join("\n");
    const ev = parseLog(raw);
    expect(correlateDms(extractInboundDms(ev), extractLogReplies(ev), opts)[0].kind).toBe("answered");
  });

  it("lists a very short unanswered DM (a thank-you, an emoji) as silent by design?", () => {
    const raw = [
      "2026-12-12T09:00:00.000Z [baileys][msg] upsert=notify chat=447700900333@s.whatsapp.net id=TY1 age=0s group=false fromMe=false sender=447700900333@c.us phone=447700900333 name=Cem type=chat bodyLen=2 media=false mentions=0",
      "2026-12-12T09:00:01.000Z [dm] resolved from=447700900333@s.whatsapp.net phone=447700900333 name=Cem",
      "2026-12-12T09:00:02.000Z [dm] forwarded reply from=447700900333@s.whatsapp.net authorName=Cem",
    ].join("\n");
    const ev = parseLog(raw);
    const v = correlateDms(extractInboundDms(ev), extractLogReplies(ev), opts);
    expect(v[0]).toMatchObject({ kind: "silent-by-design", why: "very short (2 chars)" });
    expect(dmFindings(v, 10)[0]).toMatchObject({ severity: "note", code: "dm-silent-by-design" });
  });

  it("uses a server 'ignoring' line near the DM as silent by design", () => {
    const dms = extractInboundDms(parseLog(ADAM_LOG));
    const v = correlateDms(dms, [], opts, [{ at: "2026-12-12T21:02:03.000Z", text: "[dm-reply] sender cm<id> belongs only to unapproved clubs; ignoring" }]);
    expect(v[0]).toMatchObject({ kind: "silent-by-design" });
  });

  it("treats a nudge as answered and a failed forward as an issue", () => {
    const raw = [
      "2026-12-12T09:00:00.000Z [baileys][msg] upsert=notify chat=447700900444@s.whatsapp.net id=N1 age=0s group=false fromMe=false sender=447700900444@c.us phone=447700900444 name=D type=image bodyLen=0 media=true mentions=0",
      "2026-12-12T09:00:01.000Z [dm] nudged non-text reply from=447700900444@s.whatsapp.net type=image",
      "2026-12-12T09:05:00.000Z [baileys][msg] upsert=notify chat=447700900555@s.whatsapp.net id=F1 age=0s group=false fromMe=false sender=447700900555@c.us phone=447700900555 name=E type=chat bodyLen=30 media=false mentions=0",
      "2026-12-12T09:05:01.000Z dm-reply forward failed: TypeError: fetch failed",
    ].join("\n");
    const ev = parseLog(raw);
    const v = correlateDms(extractInboundDms(ev), extractLogReplies(ev), opts);
    expect(v.map((x) => x.kind)).toEqual(["answered", "forward-failed"]);
    expect(dmFindings(v, 10).map((f) => f.code)).toEqual(["dm-forward-failed"]);
  });
});
