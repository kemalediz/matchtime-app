/**
 * The group invite question answered in words: the reader (Kemal, 8 Dec
 * 2026, "typed yes should be allowed"). The JSON contract and its floor,
 * what the model is shown (never the guest's name, never a link), and the
 * call's posture. No model: $0.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HAIKU_MODEL } from "../../models";
import { MIN_CACHEABLE_TOKENS, estimateTokens, type ModelRequest, type PipelineModel } from "../../pipeline/llm";
import {
  INVITE_REPLY_MIN_CONFIDENCE,
  INVITE_REPLY_STUB_FILE_ENV,
  INVITE_REPLY_SCHEMA,
  INVITE_REPLY_SYSTEM_PROMPT,
  buildInviteReplyUserTurn,
  inviteQuestionForModel,
  parseInviteReply,
  readInviteReply,
  type InviteReplyContext,
} from "../invite-reply-reader";
import { guestGroupInviteEn } from "../../i18n/guest-group-invite.en";

function fakeModel(text: string, seen: ModelRequest[] = []): PipelineModel {
  return {
    name: "fake",
    complete: async (req) => {
      seen.push(req);
      return { text, stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, ms: 0 };
    },
  };
}

const ASK = guestGroupInviteEn.ask_dm({ club: "FNF", day: "Tuesday 8 December", link: "https://matchtime.ai/r/SIGNED123" });
const CTX: InviteReplyContext = {
  now: new Date("2026-12-09T12:00:00Z"),
  role: "guest",
  club: "FNF",
  question: inviteQuestionForModel("guest", "FNF", ASK),
  askedAt: new Date("2026-12-09T10:05:00Z"),
  quoted: false,
};

describe("the prompt", () => {
  it("stays over Haiku 5.5's prompt-cache floor", () => {
    expect(estimateTokens(INVITE_REPLY_SYSTEM_PROMPT)).toBeGreaterThanOrEqual(MIN_CACHEABLE_TOKENS[HAIKU_MODEL]);
  });
  it("defines each answer once, has no em or en dash, and English and Turkish examples", () => {
    for (const a of ["yes", "no", "later", "neither"]) expect(INVITE_REPLY_SYSTEM_PROMPT.split(`- "${a}":`).length - 1).toBe(1);
    expect(INVITE_REPLY_SYSTEM_PROMPT).not.toMatch(/[–—]/);
    expect(INVITE_REPLY_SYSTEM_PROMPT).toContain('"evet"');
    expect(INVITE_REPLY_SYSTEM_PROMPT).toContain('"hayır, sağ ol"');
    expect(INVITE_REPLY_SYSTEM_PROMPT).toContain('"şimdi değil"');
    expect(INVITE_REPLY_SYSTEM_PROMPT).toContain('"belki sonra"');
  });
});

describe("unsure between no and later: no (Kemal, 8 Dec 2026 14:17)", () => {
  it("never tells the model to pick later when unsure", () => {
    expect(INVITE_REPLY_SYSTEM_PROMPT).not.toMatch(/pick "?later"?/i);
    expect(INVITE_REPLY_SYSTEM_PROMPT).toMatch(/unsure between "no" and "later", pick "no"/);
  });
  it("a no thanks with a vague softener is a no example, not a later one", () => {
    const line = (a: string) => INVITE_REPLY_SYSTEM_PROMPT.split("\n").find((l) => l.startsWith(`${a}: `)) ?? "";
    expect(line("no")).toContain('"no thanks, maybe another time"');
    expect(line("later")).not.toContain("no thanks");
  });
  it("never claims what MatchTime's reply says (it is passed in), and states the organiser rule once", () => {
    expect(INVITE_REPLY_SYSTEM_PROMPT).not.toMatch(/will ask again after his next game\)/);
    expect(INVITE_REPLY_SYSTEM_PROMPT.split('"not this one"').length - 1).toBe(1);
    expect(INVITE_REPLY_SYSTEM_PROMPT.split("Only a guest can answer").length - 1).toBe(1);
  });
  it("explains a take-back after his not now: only a clear change of mind counts", () => {
    expect(INVITE_REPLY_SYSTEM_PROMPT).toContain(`"actually no, don't ask again"`);
    expect(INVITE_REPLY_SYSTEM_PROMPT).toContain('"actually yes, add me"');
  });
});

describe("what the model is shown", () => {
  it("the guest's own question, with its signed link hidden", () => {
    const user = buildInviteReplyUserTurn("yes please", CTX);
    expect(user).toContain("*FNF*");
    expect(user).toContain("<link>");
    expect(user).not.toContain("SIGNED123");
    expect(user).toContain("Asked to: the guest who played");
    expect(user).toContain("He swipe-replied to: nothing (a plain message)");
    expect(user.endsWith("HIS REPLY:\nyes please")).toBe(true);
  });
  it("after his not now: his earlier answer and MatchTime's reply to it, links hidden", () => {
    const reply = "👍 No problem, I'll ask again after your next game with *FNF*. https://matchtime.ai/r/SIGNED999";
    const user = buildInviteReplyUserTurn("actually no", { ...CTX, earlier: { answer: "later", at: new Date("2026-12-09T10:30:00Z"), reply } });
    expect(user).toContain("His earlier answer, Wed 9 Dec, 10:30: not now");
    expect(user).toContain("MatchTime's reply to it:\n👍 No problem, I'll ask again after your next game with *FNF*. <link>");
    expect(user).not.toContain("SIGNED999");
    expect(user.endsWith("HIS REPLY:\nactually no")).toBe(true);
    expect(buildInviteReplyUserTurn("x", CTX)).not.toContain("earlier answer");
  });
  it("an organiser's question is a fixed wording that names nobody", () => {
    const q = inviteQuestionForModel("organiser", "FNF", "🙋 Sidney B (guest from Vets) played ... https://x");
    expect(q).not.toContain("Sidney");
    expect(q).not.toContain("http");
    expect(q).toContain("FNF");
    const user = buildInviteReplyUserTurn("yes send it", { ...CTX, role: "organiser", question: q, quoted: true });
    expect(user).toContain("Asked to: an organiser of the club");
    expect(user).toContain("He swipe-replied to: the question");
  });
});

describe("parseInviteReply", () => {
  it("reads a confident yes or no", () => {
    expect(parseInviteReply('{"answer":"yes","confidence":0.95,"reasoning":"yes"}')).toMatchObject({ answer: "yes", confidence: 0.95 });
    expect(parseInviteReply('{"answer":"no","confidence":0.9,"reasoning":"no"}')).toMatchObject({ answer: "no" });
  });
  it("reads a confident later (Not now, Kemal 8 Dec), and the schema offers it", () => {
    expect(parseInviteReply('{"answer":"later","confidence":0.9,"reasoning":"not now"}')).toMatchObject({ answer: "later", confidence: 0.9 });
    expect((INVITE_REPLY_SCHEMA as { properties: { answer: { enum: string[] } } }).properties.answer.enum).toEqual(["yes", "no", "later", "neither"]);
  });
  it("a later under the floor is neither", () => {
    expect(parseInviteReply('{"answer":"later","confidence":0.6,"reasoning":"?"}')).toMatchObject({ answer: "neither", confidence: 0.6 });
  });
  it("a yes or no under the floor is neither", () => {
    expect(INVITE_REPLY_MIN_CONFIDENCE).toBe(0.8);
    expect(parseInviteReply('{"answer":"yes","confidence":0.7,"reasoning":"?"}')).toMatchObject({ answer: "neither", confidence: 0.7 });
  });
  it("anything off the contract is neither with no confidence", () => {
    expect(parseInviteReply('{"answer":"maybe","confidence":1}')).toMatchObject({ answer: "neither", confidence: 0 });
    expect(parseInviteReply("not json")).toMatchObject({ answer: "neither", confidence: 0 });
    expect(parseInviteReply('{"answer":"yes"}')).toMatchObject({ answer: "neither" });
  });
  it("clamps the confidence", () => {
    expect(parseInviteReply('{"answer":"no","confidence":4,"reasoning":""}').confidence).toBe(1);
  });
});

describe("readInviteReply", () => {
  it("sends the prompt, the turn, the schema and the Haiku posture", async () => {
    const seen: ModelRequest[] = [];
    const r = await readInviteReply("yes please", CTX, { model: fakeModel('{"answer":"yes","confidence":0.97,"reasoning":"yes"}', seen) });
    expect(r.answer).toBe("yes");
    expect(seen[0]).toMatchObject({ model: HAIKU_MODEL, system: INVITE_REPLY_SYSTEM_PROMPT, schema: INVITE_REPLY_SCHEMA, label: "guest-invite-reply" });
  });
  it("an organiser cannot say later: his not now stays a no (the organiser side unchanged)", async () => {
    const r = await readInviteReply("not now", { ...CTX, role: "organiser" }, { model: fakeModel('{"answer":"later","confidence":0.9,"reasoning":"not now"}') });
    expect(r.answer).toBe("no");
    const g = await readInviteReply("not now", CTX, { model: fakeModel('{"answer":"later","confidence":0.9,"reasoning":"not now"}') });
    expect(g.answer).toBe("later");
  });
  it("an empty reply asks nobody", async () => {
    const seen: ModelRequest[] = [];
    expect((await readInviteReply("  ", CTX, { model: fakeModel("{}", seen) })).answer).toBe("neither");
    expect(seen).toHaveLength(0);
  });
  it("no model, or a failed call: neither", async () => {
    expect((await readInviteReply("yes", CTX, { model: null })).answer).toBe("neither");
    const throwing: PipelineModel = { name: "x", complete: async () => Promise.reject(new Error("529")) };
    expect((await readInviteReply("yes", CTX, { model: throwing })).answer).toBe("neither");
  });
});

describe("the e2e test seam (no model, $0)", () => {
  afterEach(() => {
    delete process.env[INVITE_REPLY_STUB_FILE_ENV];
  });
  const ctx: InviteReplyContext = { now: new Date("2026-12-10T13:23:00Z"), role: "guest", club: "FNF", question: "Join? <link>", askedAt: new Date("2026-12-10T09:01:00Z"), quoted: false };

  it("answers by the reply body; low:<answer> is an unsure reading (below the floor: neither); unmapped is neither", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "invite-reply-stub-"));
    const file = path.join(dir, "stub.json");
    writeFileSync(file, JSON.stringify({ bodies: { Yes: "yes", "no thanks": "no", "not now": "later", "hmm yes?": "low:yes" } }));
    process.env[INVITE_REPLY_STUB_FILE_ENV] = file;
    expect(await readInviteReply("Yes", ctx)).toMatchObject({ answer: "yes", confidence: 1 });
    expect(await readInviteReply("no thanks", ctx)).toMatchObject({ answer: "no" });
    expect(await readInviteReply("not now", ctx)).toMatchObject({ answer: "later" });
    expect(await readInviteReply("hmm yes?", ctx)).toMatchObject({ answer: "neither" });
    expect(await readInviteReply("unmapped", ctx)).toMatchObject({ answer: "neither" });
  });
});
