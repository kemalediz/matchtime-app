/**
 * EVERY READER, AFTER A DELETE OR AN EDIT (2026-11-15).
 *
 * The stores are changed by `applyMessageChange`; what matters is what a
 * later answer is SHOWN. So the same in-memory tables are changed and then
 * read back through the real readers that put stored chat in front of a
 * model or into a reply:
 *
 *   - the week of chat (`week-chat.ts`): the open answer, the unified
 *     answer and the rating adjuster, players' group and HQ;
 *   - the extractors' recent chat (`group-chat-history.ts`);
 *   - HQ's log and the players' group's organiser lines (`admin-group-log.ts`):
 *     the safe-YES rule and the router's recent lines;
 *   - the squad-from-list archive (`squad-from-list.ts`), which a model reads.
 *
 * Made-up people and simulated numbers; no model is called.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { makeDb, row, type Row } from "./fake-message-db";

const NAMES = ["analyzedMessage", "groupMessage", "adminGroupMessage", "messageMentions", "deletedMessage", "sentNotification", "botJob", "user", "membership", "userAlias", "organisation", "adminSquadProposal", "adminFeeProposal", "formNote", "ratingAdjustment", "windowVerdict", "partnerAsk", "onboardingSession", "clubConnect"];
const T: Record<string, Row[]> = {};
const fake = makeDb(T, NAMES, { deletedMessage: [["chatId", "waMessageId"]] });
vi.mock("@/lib/db", () => ({
  get db() {
    return fake.db;
  },
}));

import { applyMessageChange, enforceDeletes, sweepRecentTombstones } from "../message-change";
import { mentionsAbove } from "../group-mentions";
import { decideApproval } from "../admin-group-confirm-rules";
import { sourceQuestionAnswered } from "../ask-source-rules";
import { loadHqRecentMessages } from "../hq-squad-reader";
import { recentHqMessages } from "../organiser-pick";
import { quotedLines } from "../reply-context";
import { hqWeekChat, loadWeekChat, playersWeekChat } from "../week-chat";
import { loadStoredGroupLines } from "../group-chat-history";
import { groupLogSince, hqLogSince } from "../admin-group-log";
import { loadSquadSourceMessages, readSquadLists } from "../squad-from-list";
import { loadOpenStatsClarifications } from "../pipeline/load-awaiting-answer";
import { recordAttendanceAsk } from "../attendance-ask-store";
import { latestAskFromRecords } from "../refused-ask-retry";

const NOW = new Date("2026-11-15T18:00:00.000Z");
const ago = (m: number) => new Date(NOW.getTime() - m * 60 * 1000);
const ORG = "org-a";
const G = "120363000000000111@g.us";
const HQ = "120363000000000999@g.us";
const SAM = "447700900123";
const ALI = "447700900456";
const SECRET = "my door code is 4321";
const KEEP = "see you all at 8";

const BY_SAM = { byAdmin: false, senderJids: [`${SAM}@c.us`], senderPhone: SAM };
const gid = (bare: string, phone: string, chat = G) => `false_${chat}_${bare}_${phone}@c.us`;

/** MatchTime's "Do you mean Yoobie, or is Abu Ayoub a new player?" about Sam's message (`attendance-ask-store.ts`). */
async function askAbout(bare: string, body: string, ref: string, at: Date): Promise<void> {
  const waMessageId = gid(bare, SAM);
  T.analyzedMessage.push(row({ waMessageId, orgId: ORG, groupId: G, authorUserId: "u-sam", authorPhone: SAM, authorName: "Sam", body, intent: "in", handledBy: "engine", createdAt: at }));
  await recordAttendanceAsk(ORG, "Sam", { waMessageId, body, ref, candidateIds: ["u-ali"], askerUserId: "u-sam", matchId: "m1" } as Parameters<typeof recordAttendanceAsk>[2]);
  T.sentNotification[T.sentNotification.length - 1].createdAt = at;
}

beforeEach(() => {
  // The stored rows are dated around NOW, and a change only reaches copies
  // from the 14 days before the moment it is applied (WINDOW_MS in
  // message-change.ts). Pin the clock to NOW so the window holds whatever
  // day the suite runs; on the real clock every change found nothing from
  // 29 Nov 2026 on. Only Date is faked: timers and promises run as normal.
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  for (const k of NAMES) T[k] = [];
  T.user.push({ id: "u-sam", name: "Sam Sample" }, { id: "u-ali", name: "Ali Example" });
  T.organisation.push({ id: ORG, whatsappGroupId: G, adminGroupId: HQ });
  // The players' group: Sam's secret, then Ali's line.
  T.analyzedMessage.push(
    row({ waMessageId: gid("SAMMSG000001", SAM), orgId: ORG, groupId: G, authorUserId: "u-sam", authorPhone: SAM, authorName: "Sam", body: SECRET, handledBy: "none", createdAt: ago(30) }),
    row({ waMessageId: gid("ALIMSG000001", ALI), orgId: ORG, groupId: G, authorUserId: "u-ali", authorPhone: ALI, authorName: "Ali", body: KEEP, handledBy: "none", createdAt: ago(20) }),
  );
  T.groupMessage.push(
    row({ waMessageId: gid("SAMMSG000001", SAM), orgId: ORG, waChatId: G, senderPhone: SAM, body: SECRET, timestamp: ago(30), createdAt: ago(30) }),
    row({ waMessageId: gid("ALIMSG000001", ALI), orgId: ORG, waChatId: G, senderPhone: ALI, body: KEEP, timestamp: ago(20), createdAt: ago(20) }),
  );
  // HQ: Sam's secret, and an organiser line of his from the players' group.
  T.adminGroupMessage.push(
    row({ waMessageId: gid("SAMHQ0000001", SAM, HQ), orgId: ORG, fromMatchTime: false, senderUserId: "u-sam", text: SECRET, askRef: null, createdAt: ago(15) }),
    row({ waMessageId: gid("ALIHQ0000001", ALI, HQ), orgId: ORG, fromMatchTime: false, senderUserId: "u-ali", text: KEEP, askRef: null, createdAt: ago(14) }),
    row({ waMessageId: `group:${gid("SAMMSG000001", SAM)}`, orgId: ORG, fromMatchTime: false, senderUserId: "u-sam", text: SECRET, askRef: null, createdAt: ago(30) }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

async function everythingShown(): Promise<string> {
  const shown = [
    await loadWeekChat({ orgId: ORG, channel: "group", groupId: G, since: ago(7 * 24 * 60), includeMatchTime: true }),
    await loadWeekChat({ orgId: ORG, channel: "hq", since: ago(7 * 24 * 60), includeMatchTime: true }),
    await loadWeekChat({ orgId: ORG, channel: "group", since: ago(7 * 24 * 60), includeMatchTime: false }),
    await playersWeekChat({ orgId: ORG, groupId: G, now: NOW, batch: [] }),
    await hqWeekChat({ orgId: ORG, now: NOW, messageId: "none" }),
    await loadStoredGroupLines({ orgId: ORG, groupId: G, exclude: [] }),
    await hqLogSince(ORG, ago(24 * 60)),
    await groupLogSince(ORG, ago(24 * 60)),
    await loadSquadSourceMessages(ORG, ago(24 * 60)),
  ];
  return JSON.stringify(shown);
}

describe("before anything changes, every reader shows the message (the test can see it)", () => {
  it("the secret is in every reader's output", async () => {
    const all = await everythingShown();
    expect(all.split(SECRET).length - 1).toBeGreaterThanOrEqual(9);
  });
});

describe("after a delete for everyone", () => {
  it("no reader shows the deleted text; the other lines are untouched", async () => {
    await applyMessageChange({ kind: "revoke", chatId: G, messageId: "SAMMSG000001", ...BY_SAM });
    await applyMessageChange({ kind: "revoke", chatId: HQ, messageId: "SAMHQ0000001", ...BY_SAM });
    const all = await everythingShown();
    expect(all).not.toContain("4321");
    expect(all).toContain(KEEP);
  });

  it("the players' group's week keeps Ali's line and no blank line where Sam's was", async () => {
    await applyMessageChange({ kind: "revoke", chatId: G, messageId: "SAMMSG000001", ...BY_SAM });
    const lines = await playersWeekChat({ orgId: ORG, groupId: G, now: NOW, batch: [] });
    expect(lines.map((l) => l.body)).toEqual([KEEP]);
    const stored = await loadStoredGroupLines({ orgId: ORG, groupId: G, exclude: [] });
    expect(stored.map((l) => l.body)).toEqual([KEEP]);
    const archive = await loadSquadSourceMessages(ORG, ago(24 * 60));
    expect(archive.map((m) => m.body)).toEqual([KEEP]);
  });

  it("HQ's week and log no longer have the message at all", async () => {
    await applyMessageChange({ kind: "revoke", chatId: HQ, messageId: "SAMHQ0000001", ...BY_SAM });
    expect((await hqWeekChat({ orgId: ORG, now: NOW, messageId: "none" })).map((l) => l.body)).toEqual([KEEP]);
    expect((await hqLogSince(ORG, ago(24 * 60))).map((r) => r.text)).toEqual([KEEP]);
  });
});

describe("round 14: after an edit by its author WITH its new words, every reader shows the edited words in place of the original", () => {
  const EDITED = "see you all at 8, bring bibs";
  const editTo = (chatId: string, messageId: string, text: string) => ({ kind: "edit" as const, byAdmin: false, senderJids: [`${SAM}@c.us`], senderPhone: SAM, chatId, messageId, text });

  it("the players' group and HQ: the edited words everywhere, the original nowhere", async () => {
    await applyMessageChange(editTo(G, "SAMMSG000001", EDITED));
    await applyMessageChange(editTo(HQ, "SAMHQ0000001", EDITED));
    const all = await everythingShown();
    expect(all).not.toContain("4321");
    expect(all.split(EDITED).length - 1).toBeGreaterThanOrEqual(9);
    expect((await playersWeekChat({ orgId: ORG, groupId: G, now: NOW, batch: [] })).map((l) => l.body)).toEqual([EDITED, KEEP]);
  });

  it("HQ: 'make teams from the list above' reads the EDITED list (the squad reader and the pick reader)", async () => {
    const LIST = "1. Pete\n2. Dan\n3. Felix";
    T.adminGroupMessage.push(row({ waMessageId: gid("SAMHQLIST001", SAM, HQ), orgId: ORG, fromMatchTime: false, senderUserId: "u-sam", text: "1. Pete\n2. Dan", createdAt: ago(3) }));
    await applyMessageChange(editTo(HQ, "SAMHQLIST001", LIST));
    const squad = await loadHqRecentMessages(ORG, "none", NOW);
    const pick = await recentHqMessages(ORG, "u-ali", "1", NOW, []);
    for (const lines of [squad, pick]) {
      expect(lines.map((l) => l.body)).toContain(LIST);
      expect(lines.map((l) => l.body)).not.toContain("1. Pete\n2. Dan");
    }
  });

  it("squad-from-list: a pasted list edited within the window is read AS EDITED (extract-squads is shown the edited list)", async () => {
    const PASTED = "Thursday:\n1. Pete\n2. Dan";
    const EDITED_LIST = "Thursday:\n1. Pete\n2. Dan\n3. Felix";
    T.groupMessage.push(row({ waMessageId: gid("SAMLIST00001", SAM), orgId: ORG, waChatId: G, senderPhone: SAM, body: PASTED, timestamp: ago(10), createdAt: ago(10) }));
    await applyMessageChange(editTo(G, "SAMLIST00001", EDITED_LIST));
    const window = await loadSquadSourceMessages(ORG, ago(15));
    let shown = "";
    const model = { name: "stub", complete: async (req: { user: string }) => ((shown = req.user), { text: '{"lists":[]}', usage: null }) };
    await readSquadLists(window, { model: model as never });
    expect(shown).toContain(EDITED_LIST);
    expect(shown).not.toContain("2. Dan\n\n");
    expect(window.find((m) => m.waMessageId === gid("SAMLIST00001", SAM))!.body).toBe(EDITED_LIST);
  });
});

describe("after an edit by its author (a purge)", () => {
  it("no reader shows the original words, and no new words were stored", async () => {
    const edit = { kind: "edit" as const, byAdmin: false, senderJids: [`${SAM}@c.us`], senderPhone: SAM };
    await applyMessageChange({ ...edit, chatId: G, messageId: "SAMMSG000001" });
    await applyMessageChange({ ...edit, chatId: HQ, messageId: "SAMHQ0000001" });
    const all = await everythingShown();
    expect(all).not.toContain("4321");
    expect(all).toContain(KEEP);
  });
});

describe("what a delete or an edit leaves for the follow-ups", () => {
  const RECRUIT = { v: 1, extractions: [{ extractor: "admin", facts: { kind: "admin", action: "recruit", pool: true } }] };

  it("a deleted message MatchTime asked 'who is that?' about: the question is closed, keeps no words, and an older one it superseded stays closed", async () => {
    await askAbout("SAMQ00000000", "@Match Time Abu Ayoub is IN as a guest", "Abu Ayoub", new Date(Date.now() - 20 * 60 * 1000));
    await askAbout("SAMQ00000001", "@Match Time Idirs is IN, 4321 is the door", "Idirs", new Date(Date.now() - 5 * 60 * 1000));
    expect(await loadOpenStatsClarifications(ORG)).toMatchObject([{ ref: "Idirs" }]);
    await applyMessageChange({ kind: "revoke", chatId: G, messageId: "SAMQ00000001", ...BY_SAM });
    expect(await loadOpenStatsClarifications(ORG)).toEqual([]);
    expect(JSON.stringify(T.sentNotification)).not.toMatch(/Idirs|4321/);
    expect(JSON.stringify(T.sentNotification)).toContain("Abu Ayoub");
  });

  it("a re-ask from an answer (keyed by the answer, holding the ORIGINAL's words) loses them when the original is deleted", async () => {
    const original = gid("SAMQ00000005", SAM);
    await recordAttendanceAsk(ORG, "Sam", { waMessageId: gid("SAMANSWER005", SAM), aboutMessageId: original, body: "@Match Time Idirs is IN", ref: "Idirs", candidateIds: ["u-ali"], askerUserId: "u-sam", matchId: "m1" });
    T.sentNotification[T.sentNotification.length - 1].createdAt = new Date(Date.now() - 2 * 60 * 1000);
    T.analyzedMessage.push(row({ waMessageId: original, orgId: ORG, groupId: G, authorUserId: "u-sam", authorPhone: SAM, authorName: "Sam", body: "@Match Time Idirs is IN", intent: "in", handledBy: "engine", createdAt: new Date(Date.now() - 10 * 60 * 1000) }));
    expect(await loadOpenStatsClarifications(ORG)).toMatchObject([{ aboutMessageId: original }]);
    await applyMessageChange({ kind: "revoke", chatId: G, messageId: "SAMQ00000005", ...BY_SAM });
    expect(JSON.stringify(T.sentNotification)).not.toContain("Idirs");
    expect(await loadOpenStatsClarifications(ORG)).toEqual([]);
  });

  it("another member's delete of Sam's message is refused: Sam's 'who is that?' keeps its words", async () => {
    await askAbout("SAMQ00000006", "@Match Time Idirs is IN", "Idirs", new Date(Date.now() - 5 * 60 * 1000));
    await applyMessageChange({ kind: "revoke", chatId: G, messageId: "SAMQ00000006", byAdmin: false, senderJids: [`${ALI}@c.us`], senderPhone: ALI });
    expect(await loadOpenStatsClarifications(ORG)).toMatchObject([{ ref: "Idirs" }]);
  });

  it("the refused-ask retry cannot repeat a request that was DELETED", async () => {
    const at = new Date(Date.now() - 60 * 1000);
    T.analyzedMessage.push(
      row({ waMessageId: gid("SAMASK000001", SAM), orgId: ORG, groupId: G, authorPhone: SAM, body: "@Match Time find us a player", pipelineTrace: RECRUIT, handledBy: "engine", createdAt: at }),
    );
    T.adminGroupMessage.push(
      row({ waMessageId: gid("SAMASKHQ0001", SAM, HQ), orgId: ORG, fromMatchTime: false, text: "@Match Time find us a player", pipelineTrace: RECRUIT, hqOutcome: "refused", createdAt: at }),
    );
    expect(await latestAskFromRecords({ orgId: ORG, where: "group", now: new Date() })).not.toBeNull();
    expect(await latestAskFromRecords({ orgId: ORG, where: "hq", now: new Date() })).not.toBeNull();
    await applyMessageChange({ kind: "revoke", chatId: G, messageId: "SAMASK000001", ...BY_SAM });
    await applyMessageChange({ kind: "revoke", chatId: HQ, messageId: "SAMASKHQ0001", ...BY_SAM });
    expect(await latestAskFromRecords({ orgId: ORG, where: "group", now: new Date() })).toBeNull();
    expect(await latestAskFromRecords({ orgId: ORG, where: "hq", now: new Date() })).toBeNull();
  });
});

// ── Round 8: an edit purges the TEXT and keeps the FACTS ─────────────────
describe("an author's edit: MatchTime forgets the words and otherwise behaves as today (the reviewers' probes)", () => {
  const EDIT_BY_SAM = { kind: "edit" as const, ...BY_SAM };
  const RECRUIT = { v: 1, extractions: [{ extractor: "admin", facts: { kind: "admin", action: "recruit", pool: true } }] };

  it("'try again' still repeats an EDITED ask, in the players' group and in HQ", async () => {
    const at = new Date(Date.now() - 60 * 1000);
    T.analyzedMessage.push(
      row({ waMessageId: gid("SAMASK000002", SAM), orgId: ORG, groupId: G, authorPhone: SAM, body: "@Match Time find us a player", pipelineTrace: RECRUIT, handledBy: "engine", createdAt: at }),
    );
    T.adminGroupMessage.push(
      row({ waMessageId: gid("SAMASKHQ0002", SAM, HQ), orgId: ORG, fromMatchTime: false, text: "@Match Time find us a player", pipelineTrace: RECRUIT, hqOutcome: "refused", createdAt: at }),
    );
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: G, messageId: "SAMASK000002" });
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: HQ, messageId: "SAMASKHQ0002" });
    expect(await latestAskFromRecords({ orgId: ORG, where: "group", now: new Date() })).toMatchObject({ facts: { action: "recruit", pool: true } });
    expect(await latestAskFromRecords({ orgId: ORG, where: "hq", now: new Date() })).toMatchObject({ facts: { action: "recruit", pool: true } });
    expect(JSON.stringify([T.analyzedMessage, T.adminGroupMessage])).not.toContain("find us a player");
  });

  it("the 'who is that?' about an EDITED message is KEPT open with its words for its hour (the 'Idirs' case), then the sweep takes them out", async () => {
    const Q = "@Match Time Idirs is IN tonight";
    await askAbout("SAMQ00000002", Q, "Idirs", new Date(Date.now() - 5 * 60 * 1000));
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: G, messageId: "SAMQ00000002" });
    // Only the question can still read the words: no reader of the chat shows them.
    expect(T.analyzedMessage.find((r) => r.waMessageId === gid("SAMQ00000002", SAM))!.body).toBeNull();
    expect(await everythingShown()).not.toContain("Idirs");
    expect(T.deletedMessage.find((t) => t.waMessageId === "SAMQ00000002")!.enforcedAt).toBeNull();
    const open = await loadOpenStatsClarifications(ORG);
    expect(open).toMatchObject([{ questionBody: Q, ref: "Idirs", candidateIds: ["u-ali"] }]);
    // The hour is up: the sweep takes the words out.
    const later = new Date(Date.now() + 61 * 60 * 1000);
    await sweepRecentTombstones(later);
    expect(JSON.stringify(T.sentNotification)).not.toContain("Idirs");
    expect(await loadOpenStatsClarifications(ORG, later)).toEqual([]);
    expect(T.deletedMessage.find((t) => t.waMessageId === "SAMQ00000002")!.enforcedAt).not.toBeNull();
  });

  it("a 'who is that?' written LONG after its edit's tombstone was enforced: kept due, so the sweep still takes the words out after its hour", async () => {
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: G, messageId: "SAMQ00000003" }, new Date(Date.now() - 8 * 60 * 60 * 1000));
    // The question is written now (a catch-up), and its own clear-after-write runs.
    await askAbout("SAMQ00000003", "@Match Time Idirs is IN", "Idirs", new Date());
    await enforceDeletes(G, [gid("SAMQ00000003", SAM)]);
    expect(T.deletedMessage.find((t) => t.waMessageId === "SAMQ00000003")!.enforcedAt).toBeNull();
    expect(await loadOpenStatsClarifications(ORG)).toHaveLength(1);
    await sweepRecentTombstones(new Date(Date.now() + 61 * 60 * 1000));
    expect(JSON.stringify(T.sentNotification)).not.toContain("Idirs");
  });

  it("an edited message whose 'who is that?' was already answered loses its words at once", async () => {
    await askAbout("SAMQ00000004", "@Match Time Idirs is IN", "Idirs", new Date(Date.now() - 5 * 60 * 1000));
    const ask = T.sentNotification[T.sentNotification.length - 1];
    ask.text = JSON.stringify({ ...JSON.parse(ask.text as string), answeredAt: new Date().toISOString() });
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: G, messageId: "SAMQ00000004" });
    expect(JSON.stringify(T.sentNotification)).not.toContain("Idirs");
    expect(T.deletedMessage.find((t) => t.waMessageId === "SAMQ00000004")!.enforcedAt).not.toBeNull();
  });

  it("'DM the people above' still picks the person the EDITED message tagged, never an older message's", async () => {
    T.messageMentions.push(
      row({ waMessageId: gid("ALITAG000001", ALI), orgId: ORG, chatId: G, senderUserId: "u-ali", mentions: [{ phone: "447700900777", name: "Wrong Person" }], unidentified: 0, sentAt: ago(10), createdAt: ago(10) }),
      row({ waMessageId: gid("SAMTAG000001", SAM), orgId: ORG, chatId: G, senderUserId: "u-sam", mentions: [{ phone: "447700900888", name: "Right Person" }], unidentified: 0, sentAt: ago(5), createdAt: ago(5) }),
    );
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: G, messageId: "SAMTAG000001" });
    const above = await mentionsAbove({ orgId: ORG, chatId: G, before: ago(1), excludeWaMessageIds: [] });
    expect(above?.sentAt).toEqual(ago(5));
  });

  it("HQ: an organiser's 'hold on', EDITED, still counts as somebody speaking: a bare YES then asks 'Is that YES to...?'", async () => {
    T.adminGroupMessage.push(
      row({ waMessageId: "mt:list:hold", orgId: ORG, fromMatchTime: true, askRef: "list:paste-1", text: "Adding: Zara. Say YES to apply.", createdAt: ago(4) }),
      row({ waMessageId: gid("SAMHOLD00001", SAM, HQ), orgId: ORG, fromMatchTime: false, senderUserId: "u-sam", text: "hold on, Zara can't make it", createdAt: ago(3) }),
    );
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: HQ, messageId: "SAMHOLD00001" });
    const log = await hqLogSince(ORG, ago(24 * 60));
    expect(log.find((r) => r.waMessageId === gid("SAMHOLD00001", SAM, HQ))).toMatchObject({ text: "", senderUserId: "u-sam" });
    const pending = [{ ref: "list:paste-1", askedAt: ago(4) }] as unknown as Parameters<typeof decideApproval>[0]["pending"];
    expect(decideApproval({ pending, quoted: null, log, now: NOW }).kind).not.toBe("approve");
    // No blank line is shown to a model where the words were.
    expect((await hqWeekChat({ orgId: ORG, now: NOW, messageId: "none" })).map((l) => l.body)).not.toContain("");
  });

  it("no model reader of HQ is shown a blank line: the HQ squad reader and the pick reader leave out an edited line and MatchTime's cleared question", async () => {
    T.adminGroupMessage.push(
      row({ waMessageId: "mt:list:cleared", orgId: ORG, fromMatchTime: true, askRef: "list:x", text: "Adding: Zara. Say YES", createdAt: ago(4) }),
      row({ waMessageId: gid("SAMHQ0000009", SAM, HQ), orgId: ORG, fromMatchTime: false, senderUserId: "u-sam", text: "hold on", createdAt: ago(3) }),
    );
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: HQ, messageId: "SAMHQ0000009" });
    T.adminGroupMessage.find((r) => r.waMessageId === "mt:list:cleared")!.text = ""; // a delete cleared MatchTime's question
    const squad = await loadHqRecentMessages(ORG, "none", NOW);
    const pick = await recentHqMessages(ORG, "u-ali", "1", NOW, []);
    for (const lines of [squad, pick]) {
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.map((l) => l.body.trim()).filter((b) => b === "")).toEqual([]);
    }
  });

  it("a reply quoting MatchTime's acknowledgement whose words were blanked shows no words, never a blank quote", () => {
    for (const text of [null, ""]) {
      const lines = quotedLines({ author: null, at: null, text, topic: null, matchId: null, match: null, found: true } as never);
      expect(lines[1]).toBe("(its words are not known)");
    }
  });

  it("the players' group: an organiser line EDITED after 'who shall I ask?' still counts, so the next line is not read as the answer", async () => {
    T.adminGroupMessage.push(
      row({ waMessageId: "mt:group:ask-source:pool+partners:1", orgId: ORG, fromMatchTime: true, askRef: "ask-source:pool+partners", text: "Who shall I ask?", createdAt: ago(4) }),
      row({ waMessageId: `group:${gid("SAMTALK00001", SAM)}`, orgId: ORG, fromMatchTime: false, senderUserId: "u-sam", text: "anyone got bibs?", createdAt: ago(3) }),
    );
    const before = sourceQuestionAnswered({ quoted: null, log: await groupLogSince(ORG, ago(24 * 60)), now: NOW });
    await applyMessageChange({ ...EDIT_BY_SAM, chatId: G, messageId: "SAMTALK00001" });
    const after = sourceQuestionAnswered({ quoted: null, log: await groupLogSince(ORG, ago(24 * 60)), now: NOW });
    expect(before).toBeNull();
    expect(after).toBeNull();
    expect(JSON.stringify(T.adminGroupMessage)).not.toContain("bibs");
  });
});
