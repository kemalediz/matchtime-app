import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs ops script, no types
import { formatAnalyzed, formatBotJob, formatHq, formatNotification, formatUnconfirmed, formatPlatformJob, formatSendFailed, formatStuck, londonTime, oneLine } from "../watch-format.mjs";
// @ts-expect-error plain .mjs ops script, no types
import { formatNoReply, PiTracker } from "../watch-pi.mjs";
import { parseLine } from "../../../src/lib/ops/issue-scan/log-parse";

const AT = "2026-12-14T09:47:27.000Z"; // 09:47:27 London in December

describe("oneLine and londonTime", () => {
  it("puts a body on one line and cuts it", () => {
    expect(oneLine("IN\n\n  for  Tuesday\r\nthanks")).toBe("IN / for Tuesday / thanks");
    expect(oneLine("x".repeat(250))).toHaveLength(200);
    expect(oneLine("x".repeat(250)).endsWith("...")).toBe(true);
    expect(oneLine(null)).toBe("");
  });
  it("prints London time, summer and winter", () => {
    expect(londonTime(AT)).toBe("14/12 09:47:27");
    expect(londonTime("2026-07-01T09:00:00.000Z")).toBe("01/07 10:00:00");
  });
});

describe("row lines", () => {
  it("formats every row kind", () => {
    expect(
      formatAnalyzed({ createdAt: AT, authorName: "Wasim", authorPhone: "447700900111", body: "Sorry\nOUT tomorrow", handledBy: "attendance-engine", intent: "out", action: "OUT" }, "Sutton FC"),
    ).toBe("IN   14/12 09:47:27 Sutton FC grp Wasim 447700900111: Sorry / OUT tomorrow [attendance-engine out -> OUT]");
    expect(formatHq({ createdAt: AT, fromMatchTime: false, senderName: "Org", text: "@Match Time make teams", hqOutcome: null }, "FNF")).toBe(
      "IN   14/12 09:47:27 FNF HQ Org: @Match Time make teams [-]",
    );
    expect(formatHq({ createdAt: AT, fromMatchTime: true, text: "Done" }, "FNF")).toBe("OUT  14/12 09:47:27 FNF HQ MatchTime: Done");
    expect(formatBotJob({ id: "bj1", kind: "dm", phone: "4477", text: "Hi", createdAt: AT, sentAt: AT }, "FNF")).toBe("OUT  14/12 09:47:27 FNF dm 4477: Hi (botjob bj1)");
    expect(formatBotJob({ id: "bj2", kind: "group-poll", pollQuestion: "Who?", text: "", createdAt: AT, sentAt: null }, "FNF")).toBe("OUT  14/12 09:47:27 FNF grp poll: Who? (botjob bj2)");
    expect(formatPlatformJob({ id: "pj1", kind: "dm", phone: "4477", purpose: "pool-offer", text: "Game?", status: "queued", createdAt: AT })).toBe(
      "OUT  14/12 09:47:27 dm 4477 pool-offer: Game? (platform pj1 queued)",
    );
    expect(formatNotification({ id: "sn1", kind: "dm", text: "Low numbers", createdAt: AT, targetName: "Kemal", targetPhone: "+4477" }, "Sutton FC")).toBe(
      "OUT  14/12 09:47:27 Sutton FC dm to Kemal +4477: Low numbers (notif sn1)",
    );
    expect(formatNotification({ id: "sn2", kind: "group-reply", text: "Hi", createdAt: AT }, null)).toBe("OUT  14/12 09:47:27 - group-reply to group: Hi (notif sn2)");
    expect(formatNotification({ id: "sn3", kind: "dm", text: "Hi", createdAt: AT }, null)).toContain(" dm to ?:");
    expect(formatNotification({ id: "sn4", kind: "admin-group-reply", text: "Done", createdAt: AT }, "FNF")).toBe("OUT  14/12 09:47:27 FNF HQ MatchTime: Done (notif sn4)");
    expect(formatNotification({ id: "sn5", kind: "dm", text: "Yes", createdAt: AT, jobId: "bj9", jobPhone: "447700900111", jobKind: "dm" }, "FNF")).toBe(
      "OUT  14/12 09:47:27 FNF dm to 447700900111: Yes (botjob bj9)",
    );
    expect(formatUnconfirmed({ id: "sn6", kind: "dm", text: "Hi", createdAt: AT, targetName: "Ali" }, "FNF", Date.parse(AT) + 6 * 60_000)).toBe(
      "SEND_UNCONFIRMED 14/12 09:47:27 FNF dm to Ali: Hi (notif sn6; no WhatsApp id after 6m: failed, or still held)",
    );
    expect(formatSendFailed({ id: "pj2", purpose: "otp", phone: "4477", failReason: "not-connected", failedAt: AT })).toBe("SEND_FAILED 14/12 09:47:27 platform pj2 otp to 4477: not-connected");
    expect(formatStuck("botjob", { id: "bj3", phone: "4477", sendAfter: null, createdAt: AT }, "FNF", Date.parse(AT) + 7 * 60_000)).toBe(
      "SEND_STUCK 14/12 09:47:27 botjob bj3 FNF dm 4477 unsent 7m past due",
    );
  });
});

describe("PiTracker", () => {
  const feed = (t: InstanceType<typeof PiTracker>, text: string, at: string, now: number) => t.feed(parseLine({ at, text, headline: true })!, now);

  it("prints DM_IN for Adam's DM and DM_NO_REPLY when nothing answers in 120 s", () => {
    const t = new PiTracker();
    const now = Date.parse("2026-12-12T21:01:51.482Z");
    const lines = feed(
      t,
      "[baileys][msg] upsert=notify chat=111@lid id=3AD9ADAM age=0s group=false fromMe=false sender=111@lid phone=447700900111(alt) name=Adam Test type=image bodyLen=28 media=true mentions=0",
      "2026-12-12T21:01:51.482Z",
      now,
    );
    expect(lines).toEqual(["DM_IN 12/12 21:01:51 Adam Test 447700900111 lid=111 type=image len=28 id=3AD9ADAM"]);
    feed(t, "[dm] forwarded reply from=111@lid authorName=Adam Test lid=111 alt=phone", "2026-12-12T21:02:02.383Z", now + 11_000);
    expect(t.due(now + 119_000)).toEqual([]);
    const due = t.due(now + 120_000);
    expect(due).toHaveLength(1);
    expect(formatNoReply(due[0])).toBe(
      "DM_NO_REPLY 12/12 21:01:51 Adam Test 447700900111 lid=111 type=image len=28 id=3AD9ADAM (nothing sent or queued to them within 120s)",
    );
    expect(t.due(now + 200_000)).toEqual([]);
  });

  it("a reply to the alt phone clears the DM and, with printOut, prints DM_OUT", () => {
    const t = new PiTracker({ printOut: true });
    const now = 0;
    feed(t, "[baileys][msg] upsert=notify chat=111@lid id=X1 age=0s group=false fromMe=false sender=111@lid phone=447700900111(alt) name=A type=chat bodyLen=40 media=false mentions=0", AT, now);
    const out = feed(t, "[baileys][msg] upsert=append chat=447700900111@s.whatsapp.net id=O1 age=1s group=false fromMe=true sender=447700900111@c.us phone=? name=? type=chat bodyLen=80 media=false mentions=0", AT, now + 25_000);
    expect(out).toEqual(["DM_OUT 14/12 09:47:27 to 447700900111 len=80 id=O1"]);
    expect(t.due(now + 300_000)).toEqual([]);
  });

  it("prints no DM_OUT by default but still clears the DM", () => {
    const t = new PiTracker();
    feed(t, "[baileys][msg] upsert=notify chat=4477@s.whatsapp.net id=Q1 age=0s group=false fromMe=false sender=4477@c.us phone=4477 name=D type=chat bodyLen=20 media=false mentions=0", AT, 0);
    expect(feed(t, "[baileys][msg] upsert=append chat=4477@s.whatsapp.net id=O2 age=0s group=false fromMe=true sender=4477@c.us phone=? name=? type=chat bodyLen=20 media=false mentions=0", AT, 1)).toEqual([]);
    expect(t.due(999_999)).toEqual([]);
  });

  it("a nudge clears the DM; group messages print nothing", () => {
    const t = new PiTracker();
    feed(t, "[baileys][msg] upsert=notify chat=4477@s.whatsapp.net id=N1 age=0s group=false fromMe=false sender=4477@c.us phone=4477 name=D type=image bodyLen=0 media=true mentions=0", AT, 0);
    feed(t, "[dm] nudged non-text reply from=4477@s.whatsapp.net type=image", AT, 1);
    expect(t.due(999_999)).toEqual([]);
    expect(feed(t, "[baileys][msg] upsert=notify chat=1-2@g.us id=G1 age=0s group=true fromMe=false sender=4477@c.us phone=4477 name=D type=chat bodyLen=5 media=false mentions=0", AT, 2)).toEqual([]);
  });

  it("prints failures, unreadable edits and restarts at once, and dedupes repeated errors for 10 minutes", () => {
    const t = new PiTracker();
    expect(feed(t, "[baileys][msg] upsert=notify chat=111@lid id=E1 age=1s skipped: secretEncryptedMessage (secretEncType=MESSAGE_EDIT) is not a type this bot reads target=T1 targetFromMe=false", AT, 0)).toEqual([
      "UNREADABLE 14/12 09:47:27 dm 111@lid secretEncType=MESSAGE_EDIT target=T1 targetFromMe=false id=E1",
    ]);
    expect(feed(t, '[baileys warn] smax-invalid (479): stanza rejected by server {"msgId":"3EB0X"}', AT, 0)).toEqual([
      "SEND_REJECTED 14/12 09:47:27 WhatsApp refused a send (smax-invalid 479) msgId=3EB0X",
    ]);
    expect(feed(t, "[platform] DM cmjob1 (otp) FAILED, reported as failed:", AT, 0)).toEqual(["SEND_FAILED 14/12 09:47:27 platform cmjob1 (otp) failed on the Pi"]);
    expect(feed(t, "dm-reply forward failed: TypeError: fetch failed", AT, 0)[0]).toMatch(/^DM_FWD_FAILED /);
    expect(feed(t, "MatchTime WhatsApp Bot starting...", AT, 0)).toEqual(["BOT_RESTART 14/12 09:47:27 the bot process started"]);
    expect(feed(t, "[FNF] scheduler tick failed: TypeError: fetch failed", AT, 0)).toHaveLength(1);
    expect(feed(t, "[FNF] scheduler tick failed: TypeError: fetch failed", AT, 5 * 60_000)).toEqual([]);
    expect(feed(t, "[FNF] scheduler tick failed: TypeError: fetch failed", AT, 11 * 60_000)).toHaveLength(1);
    expect(t.counts.problems).toBe(6);
  });
});
