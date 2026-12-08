/**
 * CONFIRMED AFTER THE TEAMS WERE MADE, WITH NO TEAM SLOT
 * (Sutton FC, 8 Dec 2026, match cmtbrqkyc0005009k0gn1opod).
 *
 * Teams were made at 17:54 with 12 confirmed (6 v 6). Liam joined from the
 * player pool at 18:05 and Eren as a friend at 18:21: 14 confirmed, 12 on
 * the sheet. At 18:25 "@Match Time what is the list now?" was answered with
 * the two teams only, so the organiser could not see the two new players.
 *
 * 1. Every squad or team post names the confirmed players with no slot,
 *    under "Not on a team yet: ...".
 * 2. A player who joins after the teams exist, with no slot to inherit,
 *    is announced once, with how an organiser remakes the teams (never
 *    remade by itself: making or remaking teams needs a tag).
 *    A replacement for a dropped player still takes the dropped slot.
 */
import { describe, it, expect } from "vitest";
import { decide } from "./support/stub-picks";
import { compose, unassignedConfirmedIds } from "../compose";
import { NOW, attendanceFacts, claim, msg, statusOf, world } from "./helpers";
import type { EngineResult, SpeechIntent, SquadState } from "../types";

const TWELVE = ["kemal", "elvin", "sait", "mustafa", "abid", "idris", "faris", "shaz", "adam", "efat", "usama", "karahan"];
const TEAMS = Object.fromEntries(TWELVE.map((k, i) => [k, i % 2 ? "YELLOW" : "RED"])) as Record<string, "RED" | "YELLOW">;

function tonight(o: { lang?: "en" | "tr"; extra?: string[]; listAnnouncer?: "organisers" | "matchtime"; dropped?: string[] } = {}): SquadState {
  return world({
    confirmed: [...TWELVE.filter((k) => !(o.dropped ?? []).includes(k)), ...(o.extra ?? [])],
    dropped: o.dropped,
    teams: TEAMS,
    features: { language: o.lang ?? "en", ...(o.listAnnouncer ? { listAnnouncer: o.listAnnouncer } : {}) },
  });
}

function say(state: SquadState, ...speech: SpeechIntent[]) {
  const result: EngineResult = { outcomes: [], writes: [], nextState: state, speech, degradations: [] };
  return compose(result).utterances;
}

describe("unassignedConfirmedIds: the one rule every surface reads", () => {
  it("confirmed players with no team slot, in squad order, once the teams exist", () => {
    expect(unassignedConfirmedIds(tonight({ extra: ["zair", "wasim"] }))).toEqual(["u-zair", "u-wasim"]);
  });
  it("nobody before the teams are made", () => {
    expect(unassignedConfirmedIds(world({ confirmed: [...TWELVE, "zair"] }))).toEqual([]);
  });
  it("bench and dropped players are not 'not on a team'", () => {
    const s = world({ confirmed: TWELVE, bench: ["zair"], dropped: ["wasim"], teams: TEAMS });
    expect(unassignedConfirmedIds(s)).toEqual([]);
  });
});

describe("the list after the teams: the live case", () => {
  it("'what is the list now?' answers the teams AND who is not on a team yet", () => {
    const [u] = say(tonight({ extra: ["zair", "wasim"] }), { kind: "answer_squad", messageId: "q1" });
    expect(u.text).toContain("*Red*:");
    expect(u.text).toContain("Not on a team yet: Zair Malik, Wasim Akhtar");
  });

  it("the organisers' list (HQ) carries it too", () => {
    const s = { ...tonight({ extra: ["zair"] }), forOrganisers: true };
    const [u] = say(s, { kind: "answer_squad", messageId: "q1" });
    expect(u.text).toContain("Not on a team yet: Zair Malik");
  });

  it("'show the teams' carries it", () => {
    const [u] = say(tonight({ extra: ["zair"] }), { kind: "teams_post", messageId: "t1" });
    expect(u.text).toContain("Not on a team yet: Zair Malik");
  });

  it("in Turkish", () => {
    const [u] = say(tonight({ lang: "tr", extra: ["zair", "wasim"] }), { kind: "answer_squad", messageId: "q1" });
    expect(u.text).toContain("Henüz bir takımda olmayanlar: Zair Malik, Wasim Akhtar");
  });

  it("everyone on a team: the post is exactly as before, no extra line", () => {
    const [u] = say(tonight(), { kind: "answer_squad", messageId: "q1" });
    expect(u.text).not.toMatch(/Not on a team/);
  });

  it("the line sits above the footer", () => {
    const [u] = say(tonight({ extra: ["zair"] }), { kind: "teams_post", messageId: "t1" });
    expect(u.text.indexOf("Not on a team yet")).toBeLessThan(u.text.indexOf("Objections?"));
  });
});

describe("a player who joins after the teams exist hears it once", () => {
  const selfIn = (from: string, id = "wa-in") =>
    msg({ id, from, body: "in", route: "self_att", facts: attendanceFacts([claim({ polarity: "in", confidence: 0.95 })]) });

  it("an IN with no slot to inherit: one line naming him and how to remake the teams, no remake", () => {
    const r = decide({ now: NOW, state: tonight(), messages: [selfIn("zair")] });
    expect(statusOf(r.nextState, "zair")).toBe("CONFIRMED");
    expect(r.writes.some((w) => w.kind === "team_slot_inherit" || w.kind === "team_slot_join")).toBe(false);
    expect(r.speech).toContainEqual({ kind: "unassigned_joiners", messageId: "wa-in", names: ["Zair Malik"] });
    const texts = compose(r).utterances.map((u) => u.text);
    expect(texts).toContain("Zair isn't on a team yet. Organisers: tag me with 'remake the teams' to include them.");
  });

  it("Turkish", () => {
    const r = decide({ now: NOW, state: tonight({ lang: "tr" }), messages: [selfIn("zair")] });
    const texts = compose(r).utterances.map((u) => u.text);
    expect(texts).toContain("Zair henüz bir takımda değil. Organizatörler: onu da eklemem için beni etiketleyip 'takımları yeniden kur' yazın.");
  });

  it("two joiners in one batch: one line naming both", () => {
    const r = decide({ now: NOW, state: tonight(), messages: [selfIn("zair", "wa-1"), selfIn("wasim", "wa-2")] });
    const texts = compose(r).utterances.map((u) => u.text).filter((t) => /team yet/.test(t));
    expect(texts).toEqual(["Zair and Wasim aren't on a team yet. Organisers: tag me with 'remake the teams' to include them."]);
  });

  it("an IN from someone already confirmed (and unassigned) says nothing again", () => {
    const r = decide({ now: NOW, state: tonight({ extra: ["zair"] }), messages: [selfIn("zair")] });
    expect(r.speech.some((s) => s.kind === "unassigned_joiners")).toBe(false);
  });

  it("a replacement for a dropped player still takes the slot, and no 'not on a team' line", () => {
    const r = decide({ now: NOW, state: tonight({ dropped: ["abid"] }), messages: [selfIn("zair")] });
    expect(r.writes).toContainEqual(expect.objectContaining({ kind: "team_slot_inherit", fromUserId: "u-abid", toUserId: "u-zair" }));
    expect(r.speech.some((s) => s.kind === "unassigned_joiners")).toBe(false);
    expect(r.speech.some((s) => s.kind === "replacement_teams_post")).toBe(true);
  });

  it("one slot free and two joiners: the first takes it, the second is announced, inside the one teams post", () => {
    const r = decide({ now: NOW, state: tonight({ dropped: ["abid"] }), messages: [selfIn("zair", "wa-1"), selfIn("wasim", "wa-2")] });
    expect(r.writes).toContainEqual(expect.objectContaining({ kind: "team_slot_inherit", toUserId: "u-zair" }));
    const u = compose(r).utterances;
    expect(u).toHaveLength(1);
    // The list line names him once; under it, only the organisers' instruction.
    expect(u[0].text).toContain("Not on a team yet: Wasim Akhtar\nOrganisers: tag me with 'remake the teams' to include them.");
    expect(u[0].text).not.toContain("Wasim isn't on a team yet");
  });

  it("an admin adds a player after the teams: the batch's squad post carries the list and the instruction, no second line", () => {
    const r = decide({
      now: NOW,
      state: tonight(),
      messages: [
        msg({
          id: "wa-add",
          from: "kemal",
          body: "@Match Time add Zair",
          tagged: true,
          route: "other_att",
          facts: attendanceFacts([claim({ subject: "other", personRef: "Zair", personNamed: true, polarity: "in", confidence: 0.95 })]),
        }),
      ],
    });
    expect(statusOf(r.nextState, "zair")).toBe("CONFIRMED");
    expect(r.speech).toContainEqual({ kind: "squad_status", messageId: null });
    const u = compose(r).utterances;
    expect(u).toHaveLength(1);
    expect(u[0].messageId).toBeNull();
    expect(u[0].text).toContain("Not on a team yet: Zair Malik\nOrganisers: tag me with 'remake the teams' to include them.");
    expect(u[0].text).not.toContain("Zair isn't on a team yet");
  });

  it("the remake instruction in Turkish, under the list line", () => {
    const r = decide({ now: NOW, state: tonight({ lang: "tr", dropped: ["abid"] }), messages: [selfIn("zair", "wa-1"), selfIn("wasim", "wa-2")] });
    expect(compose(r).utterances[0].text).toContain(
      "Henüz bir takımda olmayanlar: Wasim Akhtar\nOrganizatörler: onları da eklemem için beni etiketleyip 'takımları yeniden kur' yazın.",
    );
  });

  it("a plain list question carries the list line but not the instruction (that is said once, on the join)", () => {
    const [u] = say(tonight({ extra: ["zair"] }), { kind: "answer_squad", messageId: "q1" });
    expect(u.text).not.toContain("remake the teams");
  });

  it("after kick-off: no notice", () => {
    const state = { ...tonight(), matchKickoffAt: new Date(NOW.getTime() - 60_000).toISOString() };
    const r = decide({ now: NOW, state, messages: [selfIn("zair")] });
    expect(r.speech.some((s) => s.kind === "unassigned_joiners")).toBe(false);
  });

  it("before kick-off the notice still goes", () => {
    const state = { ...tonight(), matchKickoffAt: new Date(NOW.getTime() + 3 * 3600_000).toISOString() };
    const r = decide({ now: NOW, state, messages: [selfIn("zair")] });
    expect(r.speech.some((s) => s.kind === "unassigned_joiners")).toBe(true);
  });

  it("a COMPLETED match: no notice", () => {
    const state = { ...tonight(), matchCompleted: true };
    const r = decide({ now: NOW, state, messages: [selfIn("zair")] });
    expect(r.speech.some((s) => s.kind === "unassigned_joiners")).toBe(false);
  });

  it("before the teams exist an IN is the usual tick, nothing said", () => {
    const r = decide({ now: NOW, state: world({ confirmed: TWELVE }), messages: [selfIn("zair")] });
    expect(r.speech.some((s) => s.kind === "unassigned_joiners")).toBe(false);
  });

  it("a club whose organisers announce the list: the players' group is not told", () => {
    const r = decide({ now: NOW, state: tonight({ listAnnouncer: "organisers" }), messages: [selfIn("zair")] });
    const texts = compose(r).utterances.map((u) => u.text);
    expect(texts.some((t) => /team yet/.test(t))).toBe(false);
  });
});

describe("the other surfaces read the same rule", () => {
  it("the unified answer's records: the TEAMS line says who is not on a team yet", async () => {
    const { buildUnifiedContext } = await import("../unified-answer");
    const st = tonight({ extra: ["zair", "wasim"] });
    const text = buildUnifiedContext({
      audience: "players",
      state: st,
      squadKnown: true,
      stats: null,
      results: null,
      payments: null,
      ratingProgress: null,
      history: [],
      lastBotPost: null,
      reply: null,
      now: NOW,
      question: "@Match Time what is the list now?",
      askerUserId: "u-kemal",
      askerName: "Kemal",
    } as Parameters<typeof buildUnifiedContext>[0]).text;
    expect(text).toMatch(/TEAMS \(made\): [^\n]*\. Not on a team yet \(confirmed, on neither side\): Zair Malik, Wasim Akhtar\./);
  });

  it("the unified answer's records: everyone on a team, no extra words", async () => {
    const { buildUnifiedContext } = await import("../unified-answer");
    const text = buildUnifiedContext({
      audience: "players", state: tonight(), squadKnown: true, stats: null, results: null, payments: null,
      ratingProgress: null, history: [], lastBotPost: null, reply: null, now: NOW, question: "?", askerUserId: "u-kemal", askerName: "Kemal",
    } as Parameters<typeof buildUnifiedContext>[0]).text;
    expect(text).not.toMatch(/Not on a team yet/);
  });

  it("the route's database-composed post (composeSquadStateReply) carries the line", async () => {
    const { composeSquadStateReply, SQUAD_POST_MARKER } = await import("../../group-copy");
    const out = composeSquadStateReply(
      SQUAD_POST_MARKER,
      {
        confirmed: ["A", "B", "C"],
        bench: [],
        maxPlayers: 14,
        teams: { red: ["A"], yellow: ["B"], labels: ["Red", "Yellow"], kickoff: "Tue 21:30", venue: "Goals", unassigned: ["C"] },
      },
      "en",
    );
    expect(out.text).toContain("Not on a team yet: C");
  });

  it("the notice line itself is never rewritten as a squad claim", async () => {
    const { composeSquadStateReply } = await import("../../group-copy");
    const notice = "Zair isn't on a team yet. Organisers: tag me with 'remake the teams' to include them.";
    const out = composeSquadStateReply(notice, { confirmed: ["Zair Malik"], bench: [], maxPlayers: 14 }, "en");
    expect(out).toEqual({ text: notice, composed: false });
  });
});
