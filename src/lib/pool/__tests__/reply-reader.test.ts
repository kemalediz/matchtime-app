/**
 * THE POOL'S DM READER (slice L6, 2026-10-24; rewritten 2026-11-04 for his
 * times and formats): the prompt, the user turn, the JSON contract, and
 * that every failure reads as "neither". The model itself is the paid
 * check (scripts/live-check-pool-reply.ts).
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HAIKU_MODEL } from "../../models";
import { MIN_CACHEABLE_TOKENS, estimateTokens, type ModelRequest, type PipelineModel } from "../../pipeline/llm";
import {
  POOL_REPLY_CALL,
  POOL_REPLY_SCHEMA,
  POOL_REPLY_STUB_FILE_ENV,
  POOL_REPLY_SYSTEM_PROMPT,
  buildPoolReplyUserTurn,
  parsePoolReply,
  readPoolReply,
  type PoolReplyContext,
} from "../reply-reader";

const NOW = new Date("2026-10-27T12:00:00Z");
const CTX: PoolReplyContext = {
  now: NOW,
  ownClub: null,
  quotedIndex: null,
  profile: { days: [{ day: 2, any: true, ranges: [] }, { day: 6, any: false, ranges: [{ from: "09:00", to: "12:00" }] }], formats: [], maxMiles: 3, level: null },
  detailsAsk: null,
  quotedAsk: false,
  offers: [
    {
      state: "open",
      sentAt: new Date("2026-10-27T11:00:00Z"),
      text: "⚽ *FNF* needs 1 player for a 7-a-side football game\n📅 *Friday 30 Oct, 20:30* (60 mins)\nWould you like the place? Reply here, or tap to answer: https://matchtime.ai/play/offer/abc.SECRETHMAC\n\nStop or change them: https://matchtime.ai/r/SHORTCODE",
    },
  ],
};

function fakeModel(text: string, seen: ModelRequest[] = []): PipelineModel {
  return {
    name: "fake",
    complete: async (req) => {
      seen.push(req);
      return { text, stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, ms: 0 };
    },
  };
}

describe("the prompt", () => {
  it("stays over Haiku 5.5's prompt-cache floor, so its cache marker does something", () => {
    expect(estimateTokens(POOL_REPLY_SYSTEM_PROMPT)).toBeGreaterThanOrEqual(MIN_CACHEABLE_TOKENS[HAIKU_MODEL]);
  });
  it("names each answer once, carries no em or en dash, and has English and Turkish examples", () => {
    for (const i of ["accept", "decline", "stop", "question", "play", "details", "neither"]) {
      expect(POOL_REPLY_SYSTEM_PROMPT.match(new RegExp(`^- "${i}":`, "gm"))).toHaveLength(1);
    }
    expect(POOL_REPLY_SYSTEM_PROMPT).not.toMatch(/[—–]/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/English \| Turkish/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/gelemiyorum|varım/);
  });
  it("runs on Haiku 5.5 with the house thinking, structured output", () => {
    expect(POOL_REPLY_CALL.model).toBe(HAIKU_MODEL);
    expect(POOL_REPLY_SCHEMA).toMatchObject({
      type: "object",
      required: ["intent", "confidence", "pick", "hours", "not_days", "formats", "any_format", "level", "max_miles", "reasoning"],
      additionalProperties: false,
    });
  });
  it("asks for the times and formats only as data: days by number, 24-hour times, football's formats", () => {
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/"hours"/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/0 is Sunday/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/24:00/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/hafta içi/);
  });
  it("asks how far he will travel as a number of miles, 0 when he did not say (2026-12-08)", () => {
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/"max_miles"/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/km/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/minutes/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/\bmil\b/);
    expect(POOL_REPLY_SYSTEM_PROMPT.match(/^- "max_miles":/gm)).toHaveLength(1);
  });
  it("a distance he states about a game is not his limit, and a question about an offer wins over details (review, 2026-12-08)", () => {
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("only 2 miles from me, nice");
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("bana sadece 2 mil");
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("divide by 1.6");
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain('"how far is it? I only go 3 miles" is "question"');
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/stop wins over everything.*a clear yes or no to a game offer wins over a question and over details.*a question about a game offer wins over details/);
  });
});

describe("the prompt: his own message with no offer to answer (T606, 14 Dec 2026)", () => {
  it("'play' is wanting a game or asking which games there are, a game he saw elsewhere included", () => {
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("can you sign me up for this?");
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("when's the next game?");
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("bir sonraki maç ne zaman?");
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/picture|newsletter/);
  });
  it("a question with no offer it is about is still 'question' (MatchTime says what it can help with)", () => {
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("do you have a women's team?");
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain("kadın takımınız var mı?");
  });
  it("with an open offer, wanting a game is accepting it, and wanting to play wins over details", () => {
    expect(POOL_REPLY_SYSTEM_PROMPT).toMatch(/open game offer[^.]*"accept"[^.]*not "play"/);
    expect(POOL_REPLY_SYSTEM_PROMPT).toContain('"sign me up, I\'m free Tuesdays" is "play"');
  });
  it("a number from a numbered list is 'pick', defined once", () => {
    expect(POOL_REPLY_SYSTEM_PROMPT.match(/^- "pick":/gm)).toHaveLength(1);
    expect(POOL_REPLY_SCHEMA).toMatchObject({ properties: { pick: { type: "integer" } } });
  });
});

describe("the user turn", () => {
  it("carries the offers newest first with their state, his club, the quote, and his reply last", () => {
    const turn = buildPoolReplyUserTurn("yes please", { ...CTX, ownClub: "Sutton FC", quotedIndex: 0 });
    expect(turn).toMatch(/His own club: Sutton FC/);
    expect(turn).toMatch(/\[1\] .*open/);
    expect(turn).toMatch(/He swipe-replied to: offer \[1\]/);
    expect(turn.trimEnd().endsWith("HIS REPLY:\nyes please")).toBe(true);
  });
  it("never shows the model a signed link: every URL is <link>", () => {
    const turn = buildPoolReplyUserTurn("ok", CTX);
    expect(turn).not.toMatch(/https?:\/\//);
    expect(turn).not.toContain("SECRETHMAC");
    expect(turn).not.toContain("SHORTCODE");
    expect(turn).toContain("<link>");
  });
  it("says so when he is in no club and did not swipe-reply", () => {
    const turn = buildPoolReplyUserTurn("ok", CTX);
    expect(turn).toMatch(/His own club: none/);
    expect(turn).toMatch(/He swipe-replied to: nothing/);
  });
  it("shows his profile's days, hours and formats, Monday first, in plain words", () => {
    const turn = buildPoolReplyUserTurn("ok", CTX);
    expect(turn).toMatch(/His pool profile: Tuesday \(day 2\) any time; Saturday \(day 6\) 09:00 to 12:00\. Football formats: any\. Level: not given\. Travels up to 3 miles\./);
  });
  it("carries MatchTime's question about his times and formats, links hidden, and a swipe-reply to it", () => {
    const ask = { sentAt: new Date("2026-10-27T10:00:00Z"), text: "What times suit you? Change them: https://matchtime.ai/r/SECRET" };
    const turn = buildPoolReplyUserTurn("after 7", { ...CTX, offers: [], detailsAsk: ask, quotedAsk: true });
    expect(turn).toMatch(/MatchTime's question about his times, formats and travel distance, sent Tue 27 Oct, 10:00:\nWhat times suit you\? Change them: <link>/);
    expect(turn).not.toContain("SECRET");
    expect(turn).toMatch(/Game offers MatchTime sent him, newest first:\n\(none\)/);
    expect(turn).toMatch(/He swipe-replied to: the question about his times, formats and travel distance/);
  });
  it("says when there is no question and no profile to show", () => {
    const turn = buildPoolReplyUserTurn("ok", { ...CTX, profile: null });
    expect(turn).toMatch(/MatchTime's question about his times, formats and travel distance: none/);
    expect(turn).toMatch(/His pool profile: not shown/);
  });
});

describe("parsePoolReply", () => {
  const NO_DETAILS = { hours: [], notDays: [], formats: [], anyFormat: false, level: null, maxMiles: null };
  it("reads the contract", () => {
    expect(parsePoolReply('{"intent":"accept","confidence":0.92,"reasoning":"yes"}')).toEqual({ intent: "accept", confidence: 0.92, reasoning: "yes", pick: 0, details: NO_DETAILS });
  });
  it("reads 'play', and the number he picked from a list (a whole number of 1 or more; else 0)", () => {
    expect(parsePoolReply('{"intent":"play","confidence":0.9,"reasoning":"wants a game"}')).toMatchObject({ intent: "play", pick: 0 });
    expect(parsePoolReply('{"intent":"accept","confidence":0.9,"pick":2,"reasoning":""}').pick).toBe(2);
    for (const bad of ['-1', '1.5', '"2"', '0']) expect(parsePoolReply(`{"intent":"accept","confidence":0.9,"pick":${bad},"reasoning":""}`).pick).toBe(0);
  });
  it("reads his times and formats for details, as plain data", () => {
    const raw = JSON.stringify({
      intent: "details",
      confidence: 0.9,
      hours: [{ day: 2, from: "19:00", to: "24:00" }, { day: "x", from: 1 }],
      not_days: [6, "y"],
      formats: [5, 7, "11"],
      any_format: false,
      level: "intermediate",
      max_miles: 10,
      reasoning: "times",
    });
    expect(parsePoolReply(raw)).toEqual({
      intent: "details",
      confidence: 0.9,
      reasoning: "times",
      pick: 0,
      details: { hours: [{ day: 2, from: "19:00", to: "24:00" }], notDays: [6], formats: [5, 7], anyFormat: false, level: "intermediate", maxMiles: 10 },
    });
  });
  it("a distance of 0, below 0, or not a number is no distance; a fraction is kept for the rules to round", () => {
    const miles = (v: unknown) => parsePoolReply(JSON.stringify({ intent: "details", confidence: 1, max_miles: v, reasoning: "" })).details.maxMiles;
    expect(miles(0)).toBeNull();
    expect(miles(-2)).toBeNull();
    expect(miles("5")).toBeNull();
    expect(miles(undefined)).toBeNull();
    expect(miles(6.2)).toBe(6.2);
    expect(parsePoolReply('{"intent":"accept","confidence":1,"max_miles":5,"reasoning":""}').details.maxMiles).toBeNull();
  });
  it("a level off the scale is no level; details on another intent are dropped", () => {
    expect(parsePoolReply('{"intent":"details","confidence":1,"level":"decent","any_format":true,"reasoning":""}').details).toEqual({ ...NO_DETAILS, anyFormat: true });
    expect(parsePoolReply('{"intent":"accept","confidence":1,"formats":[5],"reasoning":""}').details).toEqual(NO_DETAILS);
  });
  it("keeps a low confidence as it is (the rules decide the re-ask)", () => {
    expect(parsePoolReply('{"intent":"decline","confidence":0.4,"reasoning":"?"}')).toMatchObject({ intent: "decline", confidence: 0.4 });
  });
  it("clamps the confidence", () => {
    expect(parsePoolReply('{"intent":"stop","confidence":7,"reasoning":""}').confidence).toBe(1);
  });
  it("anything unknown or broken is neither with no confidence", () => {
    expect(parsePoolReply('{"intent":"maybe","confidence":0.9}')).toMatchObject({ intent: "neither" });
    expect(parsePoolReply("not json")).toMatchObject({ intent: "neither", confidence: 0 });
    expect(parsePoolReply("")).toMatchObject({ intent: "neither", confidence: 0 });
  });
});

describe("readPoolReply", () => {
  afterEach(() => {
    delete process.env[POOL_REPLY_STUB_FILE_ENV];
  });

  it("sends the prompt, the turn, the schema and the Haiku posture", async () => {
    const seen: ModelRequest[] = [];
    const r = await readPoolReply("I'm in", CTX, { model: fakeModel('{"intent":"accept","confidence":0.9,"reasoning":"in"}', seen) });
    expect(r.intent).toBe("accept");
    expect(seen[0]).toMatchObject({ model: HAIKU_MODEL, system: POOL_REPLY_SYSTEM_PROMPT, schema: POOL_REPLY_SCHEMA, label: "pool-reply" });
    expect(seen[0].user).toContain("HIS REPLY:\nI'm in");
  });
  it("an empty reply asks nobody", async () => {
    const seen: ModelRequest[] = [];
    expect((await readPoolReply("   ", CTX, { model: fakeModel("{}", seen) })).intent).toBe("neither");
    expect(seen).toHaveLength(0);
  });
  it("no model, or a failed call: neither", async () => {
    expect((await readPoolReply("yes", CTX, { model: null })).intent).toBe("neither");
    const throwing: PipelineModel = { name: "x", complete: async () => Promise.reject(new Error("529")) };
    expect((await readPoolReply("yes", CTX, { model: throwing })).intent).toBe("neither");
  });
  it("the test seam answers by the reply body, with low:<intent> for an unsure reading", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pool-reply-stub-"));
    const file = path.join(dir, "stub.json");
    writeFileSync(
      file,
      JSON.stringify({ bodies: { "yes please": "accept", "hmm maybe": "low:accept", "after 7, 5s": 'details:{"hours":[{"day":2,"from":"19:00","to":"24:00"}],"formats":[5]}' } }),
    );
    process.env[POOL_REPLY_STUB_FILE_ENV] = file;
    expect(await readPoolReply("yes please", CTX)).toMatchObject({ intent: "accept", confidence: 1 });
    expect(await readPoolReply("hmm maybe", CTX)).toMatchObject({ intent: "accept", confidence: 0.5 });
    expect(await readPoolReply("after 7, 5s", CTX)).toMatchObject({
      intent: "details",
      confidence: 1,
      details: { hours: [{ day: 2, from: "19:00", to: "24:00" }], formats: [5], notDays: [], anyFormat: false, level: null, maxMiles: null },
    });
    expect(await readPoolReply("unmapped", CTX)).toMatchObject({ intent: "neither" });
  });
});
