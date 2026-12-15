/**
 * §10 STEP 8 — the `balancer` route's `generate` action, owned end to
 * end.
 *
 * Every test here is an OWNERSHIP test before it is a behaviour test,
 * because ownership is where this step can hurt somebody. What is
 * different about step 8, and what every test below is really about:
 * "handed back" no longer means the mega-prompt answers it. It means
 * SILENCE plus one operator note. So the bar for owning a message is
 * higher AND the bar for refusing one is higher, in opposite directions.
 *
 * The properties that matter most, in order:
 *
 *   1. NOTHING IS OWNED BY DEFAULT. Flag off → not one model call.
 *   2. THE TAG IS REQUIRED. Both team intents are in `ACTIONY_INTENTS`.
 *   3. ONE GENERATE PER BATCH, AND IT IS THE LAST ONE
 *      (`route.ts:2084-2100`). Two balancer runs one line apart is the
 *      worst possible answer to the same request typed twice.
 *   4. `show` IS NOT OWNED HERE and `generate` IS NOT OWNED THERE. Two
 *      owners for one route, disjoint on a fact.
 *   5. THE POST NEVER OUTRUNS THE WRITE. A generation that threw says
 *      nothing at all (§3.2 S7, the 2026-05-15 Erdal incident).
 *   6. THE COPY IS THE SHIPPED COPY, byte for byte.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import type { ModelRequest, ModelResponse, PipelineModel } from "../pipeline/llm";
import type { EngineResult, Route, SquadState } from "../pipeline/types";
import type { OrgFeatures } from "../org-features";
import type { PersonPick, PersonPicker, WhoRequest } from "../pipeline/who-is-who";
import { NOW, fullName, world, type WorldOpts } from "../pipeline/__tests__/helpers";
import { en } from "../i18n/strings.en";
import { tr } from "../i18n/strings.tr";
import {
  runTeamOpsBatch,
  describeTeamOpsBatch,
  teamActionOf,
  TEAM_OPS_ROUTES,
  TEAM_OPS_ACTIONS,
  type TeamOpsBatchMessage,
  type TeamOpsBatchDeps,
} from "../team-ops-engine-batch";
import {
  TEAM_OPS_NO_MATCH_REPLY,
  composeBalancerRefusal,
  composeGenerateTeamsReply,
  type TeamGenerationOutcome,
} from "../team-ops-engine";

// ── Fixtures ───────────────────────────────────────────────────────────

const SQUAD = [
  "kemal",
  "elvin",
  "sait",
  "mustafa",
  "abid",
  "idris",
  "faris",
  "shaz",
  "adam",
  "efat",
  "usama",
  "karahan",
  "zair",
  "wasim",
];

function squadWorld(over: WorldOpts = {}): SquadState {
  return world({ confirmed: SQUAD, ...over });
}

const FEATURES_ON: OrgFeatures = {
  botEnabled: true,
  attendance: true,
  bench: true,
  teamBalancing: true,
  momVoting: true,
  playerRating: true,
  reminders: true,
  statsQa: true,
  paymentTracking: false,
  paymentCollection: false,
  squadFromList: false,
  language: "en",
  rollingSquad: false,
  benchPickMode: "first-come",
  badgeAnnouncements: true,
  squadMode: "weekly",
};

/** A model that answers from a table keyed on the message body, and
 *  COUNTS its calls — "the flag is off so nothing was spent" is only
 *  true if nobody called it. */
function stubModel(table: Record<string, unknown>, opts: { throwOn?: string } = {}) {
  const calls: string[] = [];
  const model: PipelineModel = {
    name: "test-stub",
    async complete(req: ModelRequest): Promise<ModelResponse> {
      const body = req.user.split("\n").slice(-1)[0];
      calls.push(`${req.label}|${body}`);
      if (opts.throwOn && body.includes(opts.throwOn)) throw new Error("529 Overloaded");
      const payload = table[body];
      if (payload === undefined) throw new Error(`no stub for "${body}"`);
      return {
        text: JSON.stringify(payload),
        stopReason: "end_turn",
        usage: { inputTokens: 900, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costUsd: 0.0011,
        ms: 500,
      };
    },
  };
  return { model, calls };
}

/** A whole `teams` extraction, with the fields a caller does not care
 *  about defaulted. Mirrors what the extractor's schema guarantees. */
function teamsFacts(over: Record<string, unknown> = {}) {
  return {
    action: "generate",
    includeRefs: [],
    teamNames: [],
    swaps: [],
    pairings: [],
    ...over,
  };
}

interface Recorder {
  /** Every `forceConfirm` call, in order. */
  confirmed: Array<{ matchId: string; userId: string; ref: string; actorUserId: string | null }>;
  /** Every `generateTeams` call, in order. */
  generated: Array<{
    matchId: string;
    pinnedToTeam?: Record<string, "RED" | "YELLOW">;
    teamNames?: [string, string];
    together?: string[][];
    apart?: string[][];
  }>;
  deps: TeamOpsBatchDeps;
}

const POST = "⚽ *Teams for Tue 21:30*\n\n*Red*:\n1. Kemal Ediz\n\n*Yellow*:\n1. Elvin Aliyev";

function recorder(
  model: PipelineModel,
  state: SquadState,
  over: Partial<TeamOpsBatchDeps> = {},
  outcome: TeamGenerationOutcome = { ok: true, groupPost: POST },
): Recorder {
  const confirmed: Recorder["confirmed"] = [];
  const generated: Recorder["generated"] = [];
  return {
    confirmed,
    generated,
    deps: {
      model,
      loadState: async () => state,
      loadFeatures: async () => FEATURES_ON,
      selectTeamsMatch: async () => ({ id: "match-1", date: NOW }),
      forceConfirm: async (a) => {
        confirmed.push({
          matchId: a.matchId,
          userId: a.userId,
          ref: a.ref,
          actorUserId: a.actorUserId,
        });
      },
      generateTeams: async (matchId, opts) => {
        generated.push({ matchId, ...opts });
        return outcome;
      },
      ...over,
    },
  };
}

function msg(o: Partial<TeamOpsBatchMessage> & { body: string }): TeamOpsBatchMessage {
  return {
    waMessageId: o.waMessageId ?? `wa-${o.body.slice(0, 14)}`,
    body: o.body,
    authorName: o.authorName ?? fullName("kemal"),
    senderUserId: o.senderUserId === undefined ? "u-kemal" : o.senderUserId,
    senderName: o.senderName ?? fullName("kemal"),
    // TAGGED by default: every real generate request is.
    tagged: o.tagged ?? true,
    // The Pi's mention flag, as the real Pi sets it with its "@Match Time"
    // body rewrite (review of #476), unless the case says otherwise.
    taggedExplicitly: o.taggedExplicitly ?? o.body.includes("@Match Time"),
    ...(o.repliesToMatchTime === undefined ? {} : { repliesToMatchTime: o.repliesToMatchTime }),
    // `"route" in o` and not `?? "balancer"`: an EXPLICIT `undefined` is
    // the shape of a message the router never mentioned, and it has to
    // survive the builder or the "never owned" test tests nothing.
    route: "route" in o ? o.route : "balancer",
    gated: o.gated ?? false,
  };
}

const GEN = "@Match Time generate the teams";
const SHOW_BODY = "@Match Time show the teams";

async function run(args: {
  messages: TeamOpsBatchMessage[];
  deps: TeamOpsBatchDeps;
  enabled?: Route[];
}) {
  return runTeamOpsBatch({
    orgId: "org-1",
    now: NOW,
    messages: args.messages,
    history: [],
    enabled: new Set<Route>(args.enabled ?? ["balancer"]),
    deps: args.deps,
  });
}

// ── 1. Nothing by default ──────────────────────────────────────────────

describe("the generate action owns nothing unless its flag says so", () => {
  it("makes no model call at all with the flag off", async () => {
    const { model, calls } = stubModel({});
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps, enabled: [] });
    expect(res.ownedIds.size).toBe(0);
    expect(calls).toEqual([]);
    expect(r.generated).toEqual([]);
    expect(res.cost.calls).toBe(0);
  });

  it("owns nothing for a route that is not `balancer`, even with the flag on", async () => {
    const { model, calls } = stubModel({});
    const r = recorder(model, squadWorld());
    const res = await run({
      messages: [msg({ body: GEN, route: "question" }), msg({ body: "x", route: undefined })],
      deps: r.deps,
    });
    expect(res.ownedIds.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it("owns nothing for a message step 5's gate already skipped", async () => {
    const { model, calls } = stubModel({});
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN, gated: true })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it("REQUIRES the @Match Time tag, before spending a call", async () => {
    // `generate_teams_request` is in `ACTIONY_INTENTS`
    // (`interaction-contract.ts:148-156`), so the shipped gate already
    // refuses an untagged one. Requiring it here can only own less.
    const { model, calls } = stubModel({});
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: "make the teams", tagged: false })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(calls).toEqual([]);
    expect(r.generated).toEqual([]);
  });

  it("names exactly the route and the actions it owns", () => {
    expect([...TEAM_OPS_ROUTES]).toEqual(["balancer"]);
    expect([...TEAM_OPS_ACTIONS]).toEqual(["generate"]);
  });
});

// ── 2. The happy path ──────────────────────────────────────────────────

describe("a tagged generate request builds and posts the teams", () => {
  it("runs the balancer and replies with its post, reacting ⚽", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });

    expect(res.ownedIds.size).toBe(1);
    expect(r.generated).toEqual([{ matchId: "match-1" }]);
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBe(POST);
    expect(out.react).toBe("⚽");
    expect(out.teamsGenerated).toBe(true);
    expect(out.writeFailed).toBe(false);
    expect(out.matchId).toBe("match-1");
    expect(res.generatedMatchId).toBe("match-1");
  });

  it("labels the outcome `generate_teams_request`, which route.ts:2357 depends on", async () => {
    // A team post labelled anything else has its two numbered lists read
    // as a roster by `displaysSquadState` and REPLACED by the squad
    // roster. This is a cross-module contract, not a log field.
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect([...res.outcomes.values()][0].intent).toBe("generate_teams_request");
    expect([...res.outcomes.values()][0].action).toBe("generate_teams");
  });

  // T629 (Kemal, 15 Dec 2026): making the teams is ADMIN-ONLY, in every
  // club. The same notion of organiser the clear uses: OWNER or ADMIN of
  // the club, the roster's `isAdmin` (load-state.ts).
  it("refuses a player's generate: one line, no balancer, no name lookup, nothing written", async () => {
    const { model, calls } = stubModel({ [GEN]: teamsFacts({ includeRefs: ["Zair"] }) });
    const identify = vi.fn();
    const r = recorder(model, squadWorld(), { identify: identify as unknown as PersonPicker });
    const res = await run({
      messages: [msg({ body: GEN, senderUserId: "u-zair", senderName: fullName("zair") })],
      deps: r.deps,
    });
    expect(res.ownedIds.size).toBe(1);
    expect(r.generated).toEqual([]);
    expect(r.confirmed).toEqual([]);
    expect(identify).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1); // the extractor read it; nothing else ran
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBe(en.teams_generate_organisers_only);
    expect(out.react).toBeNull();
    expect(out.intent).toBe("generate_teams_refused");
    expect(out.action).toBe("generate-teams-refused");
    expect(out.teamsGenerated).toBe(false);
    expect(res.generatedMatchId).toBeNull();
  });

  it("refuses a sender MatchTime could not place (no member id)", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN, senderUserId: null })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect([...res.outcomes.values()][0].reply).toBe(en.teams_generate_organisers_only);
  });

  it("says the refusal in the club's language", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const state = squadWorld();
    const r = recorder(model, { ...state, features: { ...state.features, language: "tr" } });
    const res = await run({ messages: [msg({ body: GEN, senderUserId: "u-zair" })], deps: r.deps });
    expect([...res.outcomes.values()][0].reply).toBe(tr.teams_generate_organisers_only);
  });

  it("in a club whose organisers post the list and teams, a player's refusal is their line (review of 7b13f781)", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld({ features: { listAnnouncer: "organisers" } }));
    const res = await run({ messages: [msg({ body: GEN, senderUserId: "u-zair" })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect([...res.outcomes.values()][0].reply).toBe("The organisers will post the teams.");
  });

  it("teams already made: a player's 'regenerate' is refused as a remake (review of 7b13f781)", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld({ teams: { kemal: "RED", elvin: "YELLOW" } }));
    const res = await run({ messages: [msg({ body: GEN, senderUserId: "u-zair" })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect([...res.outcomes.values()][0].reply).toBe(en.teams_regenerate_organisers_only);
  });

  it("teams made: a player's 'regenerate, keep Dan and Leo apart' refuses the remake and still applies the keep-apart, in one reply", async () => {
    const BODY = "@Match Time regenerate the teams, keep Sait and Abid apart";
    const { model } = stubModel({ [BODY]: teamsFacts({ apart: [["Sait", "Abid"]], swaps: [{ personRef: "Sait", team: "RED" }], includeRefs: ["Zair"] }) });
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "KEEP DONE", logReason: "keep applied" }));
    const r = recorder(model, squadWorld({ teams: { sait: "RED", abid: "RED" } }), { applySwap });
    const res = await run({ messages: [msg({ body: BODY, senderUserId: "u-zair", senderName: fullName("zair") })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect(r.confirmed).toEqual([]);
    expect(applySwap).toHaveBeenCalledTimes(1);
    const call = (applySwap.mock.calls[0] as unknown as [{ facts: { apart?: string[][]; swaps: unknown[]; moves?: unknown[] }; organiser?: boolean }])[0];
    // Only the keep-apart is applied: the build's side pins and includes are not.
    expect(call.facts.apart).toEqual([["Sait", "Abid"]]);
    expect(call.facts.swaps).toEqual([]);
    expect(call.organiser).toBe(false);
    expect(res.outcomes.size).toBe(1);
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBe(`${en.teams_regenerate_organisers_only}\n\nKEEP DONE`);
    expect(out.react).toBe("✅");
    expect(out.teamsGenerated).toBe(false);
  });

  it("no teams yet: a player's 'make the teams, keep Dan and Leo apart' is refused and nothing else is tried", async () => {
    const BODY = "@Match Time make the teams, keep Sait and Abid apart";
    const { model } = stubModel({ [BODY]: teamsFacts({ apart: [["Sait", "Abid"]] }) });
    const applySwap = vi.fn();
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: BODY, senderUserId: "u-zair" })], deps: r.deps });
    expect(applySwap).not.toHaveBeenCalled();
    expect([...res.outcomes.values()][0].reply).toBe(en.teams_generate_organisers_only);
  });

  it("a swap is told who asked: an organiser or a player (review of 7b13f781)", async () => {
    const SWAP = "@Match Time swap Sait and Abid";
    const { model } = stubModel({ [SWAP]: teamsFacts({ action: "swap", moves: ["Sait", "Abid"] }) });
    const applySwap = vi.fn(async () => ({ kind: "refused" as const, reply: "no", logReason: "x" }));
    const r = recorder(model, squadWorld(), { applySwap });
    await run({ messages: [msg({ body: SWAP, senderUserId: "u-kemal" })], deps: r.deps });
    await run({ messages: [msg({ body: SWAP, senderUserId: "u-zair" })], deps: r.deps });
    const flags = applySwap.mock.calls.map((c) => (c as unknown as [{ organiser?: boolean }])[0].organiser);
    expect(flags).toEqual([true, false]);
  });

  it("an ADMIN (not only the owner) still makes them", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({
      messages: [msg({ body: GEN, senderUserId: "u-elvin", senderName: fullName("elvin") })],
      deps: r.deps,
    });
    expect(r.generated).toHaveLength(1);
    expect([...res.outcomes.values()][0].teamsGenerated).toBe(true);
  });

  it("a player's refused request does not stop an organiser's in the same batch", async () => {
    const ADMIN_GEN = "@Match Time make the teams please";
    const { model } = stubModel({ [GEN]: teamsFacts(), [ADMIN_GEN]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({
      messages: [
        msg({ body: ADMIN_GEN, senderUserId: "u-kemal" }),
        msg({ body: GEN, senderUserId: "u-zair", senderName: fullName("zair") }),
      ],
      deps: r.deps,
    });
    expect(r.generated).toHaveLength(1);
    expect(res.outcomes.get(`wa-${ADMIN_GEN.slice(0, 14)}`)?.teamsGenerated).toBe(true);
    expect(res.outcomes.get(`wa-${GEN.slice(0, 14)}`)?.reply).toBe(en.teams_generate_organisers_only);
  });

  it("selects the match through the SHIPPED selector, not SquadState.matchId", async () => {
    // `selectRegistrationMatch` answers a different question and can
    // decline to pick a match at all while a previous one is in flight —
    // precisely the evening somebody asks for the teams.
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld({ noMatch: true }), {
      selectTeamsMatch: async () => ({ id: "match-99", date: NOW }),
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(r.generated).toEqual([{ matchId: "match-99" }]);
    expect([...res.outcomes.values()][0].teamsGenerated).toBe(true);
  });
});

// ── 3. The shipped copy, carried across ────────────────────────────────

describe("the shipped sentences are reproduced, not re-invented", () => {
  it("says the shipped line and reacts 🤔 when no match qualifies", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld(), { selectTeamsMatch: async () => null });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBe("No match lined up to build teams for.");
    expect(TEAM_OPS_NO_MATCH_REPLY).toBe("No match lined up to build teams for.");
    expect(out.react).toBe("🤔");
    expect(out.teamsGenerated).toBe(false);
    expect(out.writeFailed).toBe(false);
    expect(r.generated).toEqual([]);
  });

  it("passes the balancer's own refusal through, with 🤔", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld(), {}, {
      ok: false,
      reason: "not enough confirmed players (9/14)",
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBe("Can't build teams right now: not enough confirmed players (9/14).");
    expect(out.react).toBe("🤔");
    expect(out.teamsGenerated).toBe(false);
    // NOT a failure: the group got a reason, which is the whole
    // difference between this product and a bot that shrugs.
    expect(out.writeFailed).toBe(false);
  });

  it("composes the include / pin prefixes and the unmatched suffixes in the shipped order", () => {
    expect(
      composeGenerateTeamsReply({
        groupPost: "POST",
        includedNames: ["Ibrahim Khan", "Ehtisham Ul Haq"],
        pinnedLog: ["Kemal Ediz → RED"],
        unmatchedIncludes: ["Dave"],
        unmatchedPins: ["Bazza"],
      }),
    ).toBe(
      "_Pinned per the request: Kemal Ediz → RED._\n\n" +
        "_Including Ibrahim Khan, Ehtisham Ul Haq as CONFIRMED per the request._\n\n" +
        "POST" +
        "\n\n_(couldn't find Dave in the roster, ignored)_" +
        "\n\n_(couldn't find Bazza for team pinning, ignored)_",
    );
  });

  it("composes nothing extra when the request named nobody", () => {
    expect(
      composeGenerateTeamsReply({
        groupPost: "POST",
        includedNames: [],
        pinnedLog: [],
        unmatchedIncludes: [],
        unmatchedPins: [],
      }),
    ).toBe("POST");
    expect(composeBalancerRefusal("match is completed")).toBe(
      "Can't build teams right now: match is completed.",
    );
  });
});

// ── 4. Include, pin and pair ───────────────────────────────────────────

describe("named players are force-confirmed, pinned and paired", () => {
  const INC = "@Match Time generate the teams, Zair is playing";

  it("force-confirms a bench player and says so above the post", async () => {
    const { model } = stubModel({ [INC]: teamsFacts({ includeRefs: ["Zair"] }) });
    const r = recorder(model, world({ confirmed: SQUAD, bench: ["zair"] }));
    const res = await run({ messages: [msg({ body: INC })], deps: r.deps });

    expect(r.confirmed).toEqual([
      { matchId: "match-1", userId: "u-zair", ref: "Zair", actorUserId: "u-kemal" },
    ]);
    expect([...res.outcomes.values()][0].reply).toBe(
      `_Including ${fullName("zair")} as CONFIRMED per the request._\n\n${POST}`,
    );
  });

  it("reports a name it cannot place rather than guessing, in the shipped wording", async () => {
    const { model } = stubModel({ [INC]: teamsFacts({ includeRefs: ["Bazza"] }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: INC })], deps: r.deps });
    expect(r.confirmed).toEqual([]);
    expect([...res.outcomes.values()][0].reply).toBe(
      `${POST}\n\n_(couldn't find Bazza in the roster, ignored)_`,
    );
    // …and the operator hears about it too. A line only the group sees
    // is a line nobody triages.
    expect(res.degradations.join(" ")).toMatch(/could not place Bazza/);
  });

  it("turns a named side into an absolute pin", async () => {
    const body = "@Match Time regenerate the teams, put David and Kemal together in Red team";
    const { model } = stubModel({
      [body]: teamsFacts({
        swaps: [
          { personRef: "Kemal", team: "RED" },
          { personRef: "Sait", team: "RED" },
        ],
      }),
    });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated[0].pinnedToTeam).toEqual({ "u-kemal": "RED", "u-sait": "RED" });
    expect([...res.outcomes.values()][0].reply).toBe(
      `_Pinned per the request: ${fullName("kemal")} → RED, ${fullName("sait")} → RED._\n\n${POST}`,
    );
  });

  it("passes a PAIRING to the balancer as a group (no colour invented) and confirms it above the post", async () => {
    // 2026-11-16: the balancer meets "together" itself
    // (`team-constraints.ts`), so the arbitrary RED pin is gone.
    const body = "@Match Time generate the teams, put me and Sait to the same team";
    const { model } = stubModel({ [body]: teamsFacts({ pairings: [["me", "Sait"]] }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated[0].pinnedToTeam).toBeUndefined();
    expect(r.generated[0].together).toEqual([["u-kemal", "u-sait"]]);
    expect([...res.outcomes.values()][0].reply).toBe(`${fullName("kemal")} and ${fullName("sait")} are on the same team.\n\n${POST}`);
  });

  it("a pairing beside a named side: the pin is kept, the pairing goes to the balancer as a group", async () => {
    const body = "@Match Time generate teams, Sait in yellow and put me with him";
    const { model } = stubModel({
      [body]: teamsFacts({
        swaps: [{ personRef: "Sait", team: "YELLOW" }],
        pairings: [["me", "Sait"]],
      }),
    });
    const r = recorder(model, squadWorld());
    await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated[0].pinnedToTeam).toEqual({ "u-sait": "YELLOW" });
    expect(r.generated[0].together).toEqual([["u-kemal", "u-sait"]]);
  });

  it("does not pass on a pairing that resolved to only one person, and says who it could not find", async () => {
    // A group of one constrains nothing.
    const body = "@Match Time generate teams, me and Bazza together";
    const { model } = stubModel({ [body]: teamsFacts({ pairings: [["me", "Bazza"]] }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated[0].pinnedToTeam).toBeUndefined();
    expect(r.generated[0].together).toBeUndefined();
    const out = [...res.outcomes.values()][0];
    expect(out.reasoning).toMatch(/constrains nothing/);
    expect(out.reply).toContain("couldn't find Bazza");
  });

  // ── APART (2026-11-16, the Vets: "put Dan and Craig in separate teams"
  //    was read with no field for it and silently ignored) ──────────────

  const APART = "@Match Time generate the teams, put Elvin and Sait in separate teams please";

  it("APART: passed to the balancer as a group, and the reply confirms it", async () => {
    const { model } = stubModel({ [APART]: teamsFacts({ apart: [["Elvin", "Sait"]] }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: APART })], deps: r.deps });
    expect(r.generated[0].apart).toEqual([["u-elvin", "u-sait"]]);
    expect(r.generated[0].pinnedToTeam).toBeUndefined();
    const out = [...res.outcomes.values()][0];
    expect(out.teamsGenerated).toBe(true);
    expect(out.reply).toBe(`${fullName("elvin")} and ${fullName("sait")} are on different teams.\n\n${POST}`);
  });

  it("APART on a regenerate, in Turkish: the Turkish confirmation", async () => {
    const body = "@Match Time takımları yeniden kur, Elvin ile Sait ayrı takımlarda olsun";
    const { model } = stubModel({ [body]: teamsFacts({ apart: [["Elvin", "Sait"]] }) });
    const tr = squadWorld();
    const r = recorder(model, { ...tr, features: { ...tr.features, language: "tr" as const } });
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated[0].apart).toEqual([["u-elvin", "u-sait"]]);
    expect([...res.outcomes.values()][0].reply).toBe(`${fullName("elvin")} ve ${fullName("sait")} farklı takımlarda.\n\n${POST}`);
  });

  it("APART that the balancer could not meet: the teams are posted and the reply SAYS so in one line", async () => {
    const { model } = stubModel({ [APART]: teamsFacts({ apart: [["Elvin", "Sait"]] }) });
    const r = recorder(model, squadWorld(), {}, {
      ok: true,
      groupPost: POST,
      unmet: { together: [], apart: [["u-elvin", "u-sait"]], why: { "apart:u-elvin\u0000u-sait": { reason: "sizes" } } },
    });
    const res = await run({ messages: [msg({ body: APART })], deps: r.deps });
    // The balancer's own reason, said as it is (review of #619).
    expect([...res.outcomes.values()][0].reply).toBe(
      `I couldn't split ${fullName("elvin")} and ${fullName("sait")} between the teams. It doesn't fit the team sizes.\n\n${POST}`,
    );
  });

  it("APART and TOGETHER in one message both reach the balancer, each confirmed", async () => {
    const body = "@Match Time generate the teams, me and Abid together, Elvin and Sait apart";
    const { model } = stubModel({ [body]: teamsFacts({ pairings: [["me", "Abid"]], apart: [["Elvin", "Sait"]] }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated[0].together).toEqual([["u-kemal", "u-abid"]]);
    expect(r.generated[0].apart).toEqual([["u-elvin", "u-sait"]]);
    const reply = [...res.outcomes.values()][0].reply!;
    expect(reply).toContain(`${fullName("kemal")} and ${fullName("abid")} are on the same team.`);
    expect(reply).toContain(`${fullName("elvin")} and ${fullName("sait")} are on different teams.`);
  });

  it("APART naming somebody nobody can find: never silent, the name is reported", async () => {
    const { model } = stubModel({ [APART]: teamsFacts({ apart: [["Elvin", "Zork"]] }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: APART })], deps: r.deps });
    expect(r.generated[0].apart).toBeUndefined();
    expect([...res.outcomes.values()][0].reply).toContain("couldn't find Zork");
  });

  it("passes team names through only when the message supplied both", async () => {
    const named = "@Match Time generate the teams as Sharks and Wolves";
    const { model } = stubModel({ [named]: teamsFacts({ teamNames: ["Sharks", "Wolves"] }) });
    const r = recorder(model, squadWorld());
    await run({ messages: [msg({ body: named })], deps: r.deps });
    expect(r.generated[0].teamNames).toEqual(["Sharks", "Wolves"]);
  });

  it("still generates when asked to invent names, under the standard labels", async () => {
    // WHAT WAS LOST: the mega-prompt AUTHORED fun names for "come up
    // with fun team names". The extractor never picks anything, so the
    // request is owned and the teams are built — with the default
    // labels. Losing the joke is not losing the feature.
    const body = "@Match Time generate the teams now, come up with fun team names";
    const { model } = stubModel({ [body]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated[0].teamNames).toBeUndefined();
    expect([...res.outcomes.values()][0].teamsGenerated).toBe(true);
  });
});

// ── 5. One generate per batch ──────────────────────────────────────────

describe("several generate requests in one window produce ONE team post", () => {
  const A = "@Match Time generate the teams";
  const B = "@Match Time regenerate the teams once more";

  it("fires the LAST one and reacts ⚽ on the earlier ones", async () => {
    const { model } = stubModel({ [A]: teamsFacts(), [B]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({
      messages: [msg({ waMessageId: "wa-a", body: A }), msg({ waMessageId: "wa-b", body: B })],
      deps: r.deps,
    });

    // ONE balancer run, not two.
    expect(r.generated).toHaveLength(1);
    expect(res.ownedIds).toEqual(new Set(["wa-a", "wa-b"]));

    const first = res.outcomes.get("wa-a")!;
    expect(first.reply).toBeNull();
    expect(first.react).toBe("⚽");
    expect(first.intent).toBe("noise");
    expect(first.teamsGenerated).toBe(false);

    const last = res.outcomes.get("wa-b")!;
    expect(last.reply).toBe(POST);
    expect(last.react).toBe("⚽");
    expect(last.intent).toBe("generate_teams_request");
    expect(last.teamsGenerated).toBe(true);
  });

  it("owns the superseded duplicates so nothing else speaks for them", async () => {
    // If the earlier ones were merely handed back, `route.ts`'s
    // catch-all would raise an operator note for a message the batch
    // handled perfectly well.
    const { model } = stubModel({ [A]: teamsFacts(), [B]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({
      messages: [msg({ waMessageId: "wa-a", body: A }), msg({ waMessageId: "wa-b", body: B })],
      deps: r.deps,
    });
    expect(res.outcomes.get("wa-a")!.reasoning).toMatch(/earlier duplicate/);
  });

  it("does not treat a LONE request as a superseded duplicate", async () => {
    // The one-message case asserted from the other side, so the slice
    // arithmetic cannot be off by one without a failure here.
    const { model } = stubModel({ [A]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ waMessageId: "wa-a", body: A })], deps: r.deps });
    expect(res.outcomes.get("wa-a")!.teamsGenerated).toBe(true);
    expect(res.outcomes.get("wa-a")!.intent).toBe("generate_teams_request");
    expect(r.generated).toHaveLength(1);
  });

  it("does not look the match up at all when nothing will fire", async () => {
    // A `show` in the window is handed on before the selector is
    // reached, so a batch this module owns nothing in costs no query.
    const lookup = vi.fn(async () => ({ id: "match-1", date: NOW }));
    const { model } = stubModel({ [SHOW_BODY]: teamsFacts({ action: "show" }) });
    const r = recorder(model, squadWorld(), { selectTeamsMatch: lookup });
    await run({ messages: [msg({ body: SHOW_BODY })], deps: r.deps });
    expect(lookup).not.toHaveBeenCalled();
  });
});

// ── 6. What it refuses to own ──────────────────────────────────────────

describe("actions this module does not own are handed on, with a reason", () => {
  const SHOW = "@Match Time show the teams";

  it("does not own `show` — that is answer-batch.ts's, on the same route", async () => {
    const { model } = stubModel({ [SHOW]: teamsFacts({ action: "show" }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: SHOW })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(r.generated).toEqual([]);
    expect(res.degradations.join(" ")).toMatch(/answer-batch\.ts owns show/);
  });

  // A tagged team change the players' group does not support (a named
  // side, a pairing, one or three names) is OWNED with one honest line
  // (Kemal, 2026-09-29). The balancer never runs for it.
  it("owns a `swap` it cannot make (a named side), says so in one line, and builds nothing", async () => {
    const body = "@Match Time put Kemal in yellow";
    const { model } = stubModel({
      [body]: teamsFacts({ action: "swap", swaps: [{ personRef: "Kemal", team: "YELLOW" }] }),
    });
    const applySwap = vi.fn();
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(res.ownedIds.size).toBe(1);
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBe("Sorry, I can't do that one yet.");
    expect(out.teamsGenerated).toBe(false);
    expect(r.generated).toEqual([]);
    expect(applySwap).not.toHaveBeenCalled();
  });

  it("owns a `rename`, says so in one line, and never regenerates (c408649)", async () => {
    const body = "@Match Time rename the teams to Sharks and Wolves";
    const { model } = stubModel({
      [body]: teamsFacts({ action: "rename", teamNames: ["Sharks", "Wolves"] }),
    });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(res.ownedIds.size).toBe(1);
    expect([...res.outcomes.values()][0].reply).toBe("Sorry, I can't do that one yet.");
    // A dead end the analyze route hands to the unified answer (2026-11-17).
    expect([...res.outcomes.values()][0].intent).toBe("team_request_unsupported");
    // Why, for the unified answer that replaces the line (2026-11-18).
    // A plain sentence, never a raw action name (review of #626).
    expect([...res.outcomes.values()][0].deadEndWhy).toBe("renaming the teams is not something MatchTime does from a message");
    expect(r.generated).toEqual([]);
  });

  it("hands back facts of the wrong shape entirely", async () => {
    const { model } = stubModel({ [GEN]: { first: 5, second: 3 } });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(r.generated).toEqual([]);
  });
});

// ── 7. The org gate ────────────────────────────────────────────────────

describe("team balancing off for the org means silence, owned", () => {
  it("owns the message, says nothing, and spends no model call", async () => {
    // `route.ts:3113-3128` returns `{react: null, reply: null}`. Owning
    // that silence stops the catch-all raising an operator note about a
    // feature an admin deliberately turned off.
    const { model, calls } = stubModel({});
    const r = recorder(model, squadWorld(), {
      loadFeatures: async () => ({ ...FEATURES_ON, teamBalancing: false }),
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(1);
    expect(calls).toEqual([]);
    expect(r.generated).toEqual([]);
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBeNull();
    expect(out.react).toBeNull();
    expect(out.action).toBe("none");
    expect(out.reasoning).toMatch(/team balancing is off/);
  });
});

// ── 8. Fail open, every way it can ─────────────────────────────────────

describe("every failure leaves the teams alone and says why", () => {
  it("a state load that throws owns nothing", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld(), {
      loadState: async () => {
        throw new Error("pg is down");
      },
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(res.degradations.join(" ")).toMatch(/state load failed.*pg is down/);
  });

  it("a feature load that throws owns nothing", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld(), {
      loadFeatures: async () => {
        throw new Error("no org row");
      },
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(res.degradations.join(" ")).toMatch(/feature load failed/);
  });

  it("an extractor that throws hands THAT message on, carrying the reason", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() }, { throwOn: "generate the teams" });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(r.generated).toEqual([]);
    expect(res.degradations.join(" ")).toMatch(/529 Overloaded/);
    expect(res.degradations.join(" ")).toMatch(/nothing was said/);
  });

  it("a match lookup that throws stays SILENT rather than claiming no match", async () => {
    // Saying "No match lined up to build teams for." over a database
    // error is a confident claim nothing checked.
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld(), {
      selectTeamsMatch: async () => {
        throw new Error("timeout");
      },
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(res.degradations.join(" ")).toMatch(/match lookup failed.*timeout/);
  });

  it("an engine that throws owns nothing rather than 500ing the request", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld(), {
      decide: () => {
        throw new Error("coverage violation");
      },
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(res.degradations.join(" ")).toMatch(/the engine threw.*coverage violation/);
  });

  it("refuses the WHOLE batch if the engine proposes a write this path cannot apply", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const fake: EngineResult = {
      outcomes: [
        { messageId: "wa-x", route: "balancer", disposition: "acted", reasons: [], writes: [], react: null },
      ],
      writes: [
        {
          kind: "attendance",
          userId: "u-kemal",
          name: fullName("kemal"),
          status: "CONFIRMED",
          explicitBench: false,
          promote: false,
          sourceMessageId: "wa-x",
          reason: "smuggled",
        },
      ],
      nextState: squadWorld(),
      speech: [],
      degradations: [],
    };
    const r = recorder(model, squadWorld(), { decide: () => fake });
    const res = await run({ messages: [msg({ waMessageId: "wa-x", body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(res.degradations.join(" ")).toMatch(/cannot apply \(attendance\)/);
  });

  it("owns nothing rather than going silent if the engine proposes NO write", async () => {
    // Unreachable today: `handleTeams` emits unconditionally for a
    // tagged `generate`. Asserted anyway — "message understood, action
    // silently not taken" is this product's signature failure, and
    // "unreachable" is what the comments on four dead seatbelts said.
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const silent: EngineResult = {
      outcomes: [
        {
          messageId: "wa-x",
          route: "balancer",
          disposition: "noop",
          reasons: [],
          writes: [],
          react: null,
        },
      ],
      writes: [],
      nextState: squadWorld(),
      speech: [],
      degradations: [],
    };
    const r = recorder(model, squadWorld(), { decide: () => silent });
    const res = await run({ messages: [msg({ waMessageId: "wa-x", body: GEN })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(r.generated).toEqual([]);
    expect(res.degradations.join(" ")).toMatch(/engine proposed no write/);
  });

  it("says NOTHING at all when the balancer write throws (§3.2 S7)", async () => {
    // The 2026-05-15 Erdal incident in a different corner: announcing
    // teams the database never got.
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld(), {
      generateTeams: async () => {
        throw new Error("deadlock detected");
      },
    });
    const res = await run({ messages: [msg({ body: GEN })], deps: r.deps });
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBeNull();
    expect(out.react).toBeNull();
    expect(out.writeFailed).toBe(true);
    expect(out.action).toBe("none");
    expect(res.degradations.join(" ")).toMatch(/deadlock detected.*NOTHING was posted/);
  });

  it("says nothing when a force-include throws, rather than posting teams without them", async () => {
    // Posting line-ups that silently omit the player the message was
    // ABOUT is the failure this ordering exists to avoid.
    const body = "@Match Time generate the teams, Zair is playing";
    const { model } = stubModel({ [body]: teamsFacts({ includeRefs: ["Zair"] }) });
    const r = recorder(model, world({ confirmed: SQUAD, bench: ["zair"] }), {
      forceConfirm: async () => {
        throw new Error("row vanished");
      },
    });
    const res = await run({ messages: [msg({ body })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect([...res.outcomes.values()][0].reply).toBeNull();
    expect([...res.outcomes.values()][0].writeFailed).toBe(true);
  });
});

// ── 9. The operator's view ─────────────────────────────────────────────

describe("describeTeamOpsBatch", () => {
  it("reports the degradations even when nothing at all was owned", async () => {
    const { warns, info } = describeTeamOpsBatch(
      {
        ownedIds: new Set(),
        outcomes: new Map(),
        alsoOutcomes: new Map(),
        generatedMatchId: null,
        degradations: ["extractor died"],
        cost: { usd: 0, calls: 0, ms: 3 },
      },
      3,
    );
    expect(info).toMatch(/decided 0\/3/);
    expect(warns).toEqual(["[analyze] team-ops-engine degraded: extractor died"]);
  });

  it("is silent when there is nothing to say", () => {
    const { warns, info } = describeTeamOpsBatch(
      {
        ownedIds: new Set(),
        outcomes: new Map(),
        alsoOutcomes: new Map(),
        generatedMatchId: null,
        degradations: [],
        cost: { usd: 0, calls: 0, ms: 0 },
      },
      3,
    );
    expect(info).toBeNull();
    expect(warns).toEqual([]);
  });
});

// ── 10. The apply layer touches no database of its own ─────────────────

describe("the apply layer's dependencies are injected, asserted by scanning it", () => {
  const SRC = fs.readFileSync(path.resolve(__dirname, "..", "team-ops-engine.ts"), "utf8");

  it("imports neither db nor Prisma", () => {
    expect(SRC).not.toMatch(/from ["']\.\/db["']/);
    expect(SRC).not.toMatch(/@prisma\/client/);
    expect(SRC).not.toMatch(/\bdb\s*\./);
  });

  it("does not reach for the balancer directly — it is injected", () => {
    // `team-generation.ts` imports Prisma. A static import here would
    // pull the client into a module the corpus loads from a worker that
    // must not have it.
    expect(SRC).not.toMatch(/from ["']\.\/team-generation["']/);
    expect(SRC).toMatch(/generateTeams:/);
  });
});

// ── 9. THE 2026-09-24 SUTTON FC INCIDENT ───────────────────────────────
//
// Thu 24 Sep 22:51 BST, after a chemistry table, the admin joked "@Match
// Time put me in the same team with these guys in the match 😀". The
// teams extractor of the day said `generate` with the pairing ["me",
// "these guys"], and the balancer built the teams for Tue 29 Sep, five
// days early. Kemal's rule: teams are built only on match day (a fact,
// enforced here). Whether the words ask for new teams is the extractor's
// reading alone since 2026-10-30 (no word test): its prompt now reads a
// message that only puts people together as `swap`.

describe("teams are built only on match day, as the extractor read the ask", () => {
  const JOKE = "@Match Time put me in the same team with these guys in the match 😀";
  // The extractor's output for the joke on 24 Sep (the old prompt).
  const JOKE_AS_GENERATE = teamsFacts({ pairings: [["me", "these guys"]], teamNames: null });
  // What the rewritten teams prompt reads it as: people put together.
  const JOKE_AS_SWAP = teamsFacts({ action: "swap", pairings: [["me", "these guys"]], teamNames: null });
  const THU_2251 = new Date("2026-09-24T21:51:00Z");
  const TUE_KICKOFF = new Date("2026-09-29T19:30:00Z");
  const TUE_MORNING = new Date("2026-09-29T08:00:00Z");

  // A people-together swap is applied on the teams as they stand since
  // 2026-11-16 (`team-swap-apply.ts` "keep"); here it says it cannot place
  // "these guys", as the real one would, and never builds anything.
  const applySwap = vi.fn(async () => ({
    kind: "refused" as const,
    reply: "I haven't changed the teams. I can't find a player called *These guys* for this match.",
    logReason: "keep refused",
  }));
  async function runAt(now: Date, body: string, facts: unknown, state = squadWorld()) {
    const { model } = stubModel({ [body]: facts });
    const r = recorder(model, state, {
      selectTeamsMatch: async () => ({ id: "match-tue", date: TUE_KICKOFF }),
      applySwap,
    });
    const res = await runTeamOpsBatch({
      orgId: "org-1",
      now,
      messages: [msg({ body })],
      history: [],
      enabled: new Set<Route>(["balancer"]),
      deps: r.deps,
    });
    return { r, res, out: [...res.outcomes.values()][0] };
  }

  it("THE INCIDENT, read as before: five days early nothing is built", async () => {
    const { r, out } = await runAt(THU_2251, JOKE, JOKE_AS_GENERATE);
    expect(r.generated).toEqual([]);
    expect(r.confirmed).toEqual([]);
    expect(out.teamsGenerated).toBe(false);
    expect(out.reply).toBe("I'll build the teams on match day, just ask me then.");
  });

  it("THE INCIDENT, as the extractor reads it now: people put together, a change to the teams as they stand, nothing built", async () => {
    for (const now of [THU_2251, TUE_MORNING]) {
      applySwap.mockClear();
      const { r, out } = await runAt(now, JOKE, JOKE_AS_SWAP);
      expect(r.generated).toEqual([]);
      expect(out.teamsGenerated).toBe(false);
      expect(applySwap).toHaveBeenCalledTimes(1);
      expect(out.reply).toMatch(/I haven't changed the teams/);
    }
  });

  it("'generate the teams' five days early gets the polite reply and builds nothing", async () => {
    const { r, out } = await runAt(THU_2251, GEN, teamsFacts());
    expect(r.generated).toEqual([]);
    expect(r.confirmed).toEqual([]);
    expect(out.teamsGenerated).toBe(false);
    expect(out.reply).toBe("I'll build the teams on match day, just ask me then.");
    expect(out.writeFailed).toBe(false);
  });

  it("a force-include is NOT applied before match day either (it is part of the build)", async () => {
    const body = "@Match Time generate the teams, Zair is playing";
    const { r } = await runAt(THU_2251, body, teamsFacts({ includeRefs: ["Zair"] }));
    expect(r.confirmed).toEqual([]);
    expect(r.generated).toEqual([]);
  });

  it("'generate the teams' ON match day builds them", async () => {
    const { r, out } = await runAt(TUE_MORNING, GEN, teamsFacts());
    expect(r.generated).toEqual([{ matchId: "match-tue" }]);
    expect(out.teamsGenerated).toBe(true);
    expect(out.intent).toBe("generate_teams_request");
  });

  it("whatever the words, a generate the extractor read is built on match day: no code reads them", async () => {
    const body = "@Match Time yeniden kur şunları";
    const { r, out } = await runAt(TUE_MORNING, body, teamsFacts());
    expect(r.generated).toEqual([{ matchId: "match-tue" }]);
    expect(out.teamsGenerated).toBe(true);
  });

  it("a Turkish group hears the Turkish lines", async () => {
    const tr = squadWorld();
    const trState = { ...tr, features: { ...tr.features, language: "tr" as const } };
    const early = await runAt(THU_2251, "@Match Time takımları kur", teamsFacts(), trState);
    expect(early.r.generated).toEqual([]);
    expect(early.out.reply).toBe("Takımları maç günü kuracağım, o gün benden isteyin yeter.");

    // A rename is still the one-line "can't" (people put together are a
    // change to the teams as they stand since 2026-11-16).
    const rename = await runAt(TUE_MORNING, "@Match Time takımların adı Aslanlar ve Kaplanlar olsun", teamsFacts({ action: "rename" }), trState);
    expect(rename.r.generated).toEqual([]);
    expect(rename.out.reply).toBe("Kusura bakmayın, bunu henüz yapamıyorum.");

    const onTheDay = await runAt(TUE_MORNING, "@Match Time takımları kur", teamsFacts(), trState);
    expect(onTheDay.r.generated).toEqual([{ matchId: "match-tue" }]);
  });
});

// ── 10. A SWAP, READ BY THE TEAMS EXTRACTOR (2026-10-30) ───────────────
//
// "swap the colours", "swap A and B" used to be regex fast paths in the
// analyze route. They now come through the pipeline: router `balancer`,
// the teams extractor's `swap` facts, applied by `team-swap-apply.ts`.

describe("a swap the teams extractor read is applied from its facts, never by the balancer", () => {
  const SIDES = "@Match Time swap the colours and keep the same teams";
  const TWO = "@Match Time swap Elvin with Raihan";

  it("the two teams swap over: applied, ✅, the sheet is the reply and is not recomposed", async () => {
    const { model } = stubModel({ [SIDES]: teamsFacts({ action: "swap", swapSides: true, moves: [] }) });
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "🎨 Swapped.\n\n*Red*:\n1. A", logReason: "flipped" }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: SIDES })], deps: r.deps });
    expect(applySwap).toHaveBeenCalledTimes(1);
    expect((applySwap.mock.calls[0] as unknown[])[0]).toMatchObject({ orgId: "org-1", facts: { swapSides: true }, sender: { userId: "u-kemal" } });
    const out = [...res.outcomes.values()][0];
    expect(out).toMatchObject({ reply: "🎨 Swapped.\n\n*Red*:\n1. A", react: "✅", intent: "team_colour_swap", action: "colour-swap", teamSheetPost: true });
    expect(r.generated).toEqual([]);
  });

  it("two players: applied as a team swap", async () => {
    const { model } = stubModel({ [TWO]: teamsFacts({ action: "swap", moves: ["Elvin", "Raihan"] }) });
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "done", logReason: "slot moved" }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: TWO })], deps: r.deps });
    const out = [...res.outcomes.values()][0];
    expect(out).toMatchObject({ reply: "done", react: "✅", intent: "team_swap", action: "team-swap" });
    expect(r.generated).toEqual([]);
  });

  it("a refusal is said with its reason, no ✅, and is not a team post", async () => {
    const { model } = stubModel({ [TWO]: teamsFacts({ action: "swap", moves: ["Elvin", "Zork"] }) });
    const applySwap = vi.fn(async () => ({ kind: "refused" as const, reply: "I haven't swapped *Elvin* and *Zork*.", logReason: "unknown" }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: TWO })], deps: r.deps });
    expect([...res.outcomes.values()][0]).toMatchObject({ reply: "I haven't swapped *Elvin* and *Zork*.", react: null, action: "team-swap-refused", teamSheetPost: false });
  });

  it("a swap naming nobody it can place gets the one line", async () => {
    const { model } = stubModel({ [TWO]: teamsFacts({ action: "swap", moves: ["it", "seven"] }) });
    const applySwap = vi.fn(async () => ({ kind: "unsupported" as const, logReason: "nobody", why: 'neither "it" nor "seven" is a name MatchTime can find' }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: TWO })], deps: r.deps });
    expect([...res.outcomes.values()][0].reply).toBe("Sorry, I can't do that one yet.");
    // The same dead end as any team change this path cannot make (2026-11-17).
    expect([...res.outcomes.values()][0].intent).toBe("team_request_unsupported");
    // ...and why, as the swap said it (2026-11-18, Sutton "swap Sam with Alex").
    expect([...res.outcomes.values()][0].deadEndWhy).toBe('neither "it" nor "seven" is a name MatchTime can find');
  });

  it("'keep Elvin and Sait apart' on the teams as they stand: applied from the facts, never the balancer (2026-11-16)", async () => {
    const KEEP = "@Match Time keep Elvin and Sait apart";
    const { model } = stubModel({ [KEEP]: teamsFacts({ action: "swap", apart: [["Elvin", "Sait"]] }) });
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "🔁 Swapped *Sait* and *Abid*, nobody dropped.", logReason: "keep" }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: KEEP })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect(applySwap).toHaveBeenCalledTimes(1);
    expect((applySwap.mock.calls[0] as unknown as [{ facts: { apart: string[][] } }])[0].facts.apart).toEqual([["Elvin", "Sait"]]);
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBe("🔁 Swapped *Sait* and *Abid*, nobody dropped.");
    expect(out.react).toBe("✅");
    expect(out.teamSheetPost).toBe(true);
  });

  it("a swap that throws says nothing and is reported", async () => {
    const { model } = stubModel({ [TWO]: teamsFacts({ action: "swap", moves: ["Elvin", "Raihan"] }) });
    const applySwap = vi.fn(async () => {
      throw new Error("deadlock");
    });
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: TWO })], deps: r.deps });
    const out = [...res.outcomes.values()][0];
    expect(out.reply).toBeNull();
    expect(out.writeFailed).toBe(true);
    expect(res.degradations.join(" ")).toMatch(/deadlock/);
  });

  it("a swap and a generate in one batch: both are done, one balancer run", async () => {
    const { model } = stubModel({
      [TWO]: teamsFacts({ action: "swap", moves: ["Elvin", "Raihan"] }),
      [GEN]: teamsFacts(),
    });
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "done", logReason: "x" }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: GEN }), msg({ body: TWO })], deps: r.deps });
    expect(r.generated).toHaveLength(1);
    expect(applySwap).toHaveBeenCalledTimes(1);
    expect(res.ownedIds.size).toBe(2);
  });

  it("a WhatsApp reply to MatchTime's own post addresses it (the quoted id, a fact): the swap is made", async () => {
    const { model } = stubModel({ [TWO]: teamsFacts({ action: "swap", moves: ["Elvin", "Raihan"] }) });
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "done", logReason: "x" }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: TWO, tagged: true, taggedExplicitly: false, repliesToMatchTime: true })], deps: r.deps });
    expect(applySwap).toHaveBeenCalledTimes(1);
    expect([...res.outcomes.values()][0].reply).toBe("done");
  });

  it("not addressed (a mere mention, not a reply to MatchTime): nothing changes and nothing is said", async () => {
    const { model } = stubModel({ [TWO]: teamsFacts({ action: "swap", moves: ["Elvin", "Raihan"] }) });
    const applySwap = vi.fn();
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await run({ messages: [msg({ body: TWO, tagged: true, taggedExplicitly: false })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
    expect(applySwap).not.toHaveBeenCalled();
  });
});

describe("a declined team request is answered only when MatchTime was addressed", () => {
  it("a message that merely NAMES MatchTime is not told anything", async () => {
    const body = "the more balanced teams next time, thanks to Matchtime";
    const { model } = stubModel({ [body]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({
      messages: [msg({ body, tagged: true, taggedExplicitly: false })],
      deps: r.deps,
    });
    expect(res.ownedIds.size).toBe(0);
    expect(r.generated).toEqual([]);
  });
});

// ── 11. THE TEAM HALF OF AN ATTENDANCE MESSAGE, AND THE CLEAR (2026-10-30)

describe("a message the attendance engine owns that also asks for a team change", () => {
  const BODY = "@Match Time swap Elvin with Idris, and I'm out";

  it("the swap is made and reported apart, never owned here (one owner, one reply)", async () => {
    const { model } = stubModel({ [BODY]: teamsFacts({ action: "swap", moves: ["Elvin", "Idris"] }) });
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "swapped", logReason: "x" }));
    const r = recorder(model, squadWorld(), { applySwap });
    const res = await runTeamOpsBatch({
      orgId: "org-1",
      now: NOW,
      messages: [msg({ body: BODY, route: "self_att" })],
      history: [],
      enabled: new Set<Route>(["balancer"]),
      deps: r.deps,
      alsoTeams: new Set([`wa-${BODY.slice(0, 14)}`]),
    });
    expect(res.ownedIds.size).toBe(0);
    expect(applySwap).toHaveBeenCalledTimes(1);
    expect([...res.alsoOutcomes.values()][0]).toMatchObject({ reply: "swapped", intent: "team_swap" });
    expect(r.generated).toEqual([]);
  });

  it("without the engine's signal an attendance message is not read for the teams at all", async () => {
    const { model, calls } = stubModel({});
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: BODY, route: "self_att" })], deps: r.deps });
    expect(calls).toEqual([]);
    expect(res.alsoOutcomes.size).toBe(0);
  });

  it("a team half that is a build is left alone (the engine answered the message)", async () => {
    const { model } = stubModel({ [BODY]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await runTeamOpsBatch({
      orgId: "org-1", now: NOW, messages: [msg({ body: BODY, route: "self_att" })], history: [],
      enabled: new Set<Route>(["balancer"]), deps: r.deps, alsoTeams: new Set([`wa-${BODY.slice(0, 14)}`]),
    });
    expect(r.generated).toEqual([]);
    expect(res.alsoOutcomes.size).toBe(0);
  });
});

// ── 12. SEVERAL INSTRUCTIONS: THE ROUTER LISTED THE TEAMS (2026-11-16) ──

describe("a message whose other instructions, as the router listed them, include making the teams", () => {
  const BODY = "@Match Time switch to 7aside, take Luca to bench, Zak is IN and make the teams";
  const id = `wa-${BODY.slice(0, 14)}`;

  it("the teams are made, reported beside the owner's reply, and the message is not owned here", async () => {
    const { model } = stubModel({ [BODY]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await runTeamOpsBatch({
      orgId: "org-1", now: NOW, messages: [msg({ body: BODY, route: "other_att" })], history: [],
      enabled: new Set<Route>(["balancer"]), deps: r.deps,
      alsoTeams: new Set([id]),
      alsoTeamsGenerate: new Set([id]),
    });
    expect(res.ownedIds.size).toBe(0);
    expect(r.generated.length).toBe(1);
    expect(res.alsoOutcomes.get(id)).toMatchObject({ intent: "generate_teams_request", action: "generate_teams", teamsGenerated: true });
    expect(res.outcomes.size).toBe(0);
  });

  it("from a player, the teams half is refused in one line beside the owner's reply; nothing is made", async () => {
    const { model } = stubModel({ [BODY]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await runTeamOpsBatch({
      orgId: "org-1", now: NOW, messages: [msg({ body: BODY, route: "other_att", senderUserId: "u-sait", senderName: fullName("sait") })], history: [],
      enabled: new Set<Route>(["balancer"]), deps: r.deps,
      alsoTeams: new Set([id]),
      alsoTeamsGenerate: new Set([id]),
    });
    expect(res.ownedIds.size).toBe(0);
    expect(r.generated).toEqual([]);
    expect(res.alsoOutcomes.get(id)).toMatchObject({
      intent: "generate_teams_refused",
      action: "generate-teams-refused",
      reply: en.teams_generate_organisers_only,
      teamsGenerated: false,
    });
  });

  it("untagged, nothing is made: the teams need the tag, as alone", async () => {
    const { model } = stubModel({ [BODY]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await runTeamOpsBatch({
      orgId: "org-1", now: NOW, messages: [msg({ body: BODY, route: "other_att", tagged: false })], history: [],
      enabled: new Set<Route>(["balancer"]), deps: r.deps,
      alsoTeams: new Set([id]),
      alsoTeamsGenerate: new Set([id]),
    });
    expect(r.generated).toEqual([]);
    expect(res.alsoOutcomes.size).toBe(0);
  });
});

describe("teamActionOf: what the extractor's facts ask this path to do", () => {
  const base = { kind: "teams" as const, includeRefs: [], teamNames: null, swaps: [], moves: [], pairings: [], swapSides: false };
  it("reads every action, the extractor's future `clear` included", () => {
    expect(teamActionOf({ ...base, action: "generate" })).toBe("generate");
    expect(teamActionOf({ ...base, action: "show" })).toBe("show");
    expect(teamActionOf({ ...base, action: "swap", swapSides: true })).toBe("swap");
    expect(teamActionOf({ ...base, action: "swap", moves: ["Tom"] })).toBe("unsupported");
    expect(teamActionOf({ ...base, action: "rename" })).toBe("unsupported");
    expect(teamActionOf({ ...base, action: "clear" })).toBe("clear");
  });
});

describe("the teams extractor's `clear` (2026-10-30)", () => {
  const CLEAR = "@Match Time delete these teams, early to form them";
  it("an addressed clear runs team-clear and says its line", async () => {
    const { model } = stubModel({ [CLEAR]: teamsFacts({ action: "clear" }) });
    const clearTeams = vi.fn(async () => ({ kind: "cleared", reply: "Teams cleared. I'll build new ones on match day when asked.", logReason: "cleared" }));
    const r = recorder(model, squadWorld(), { clearTeams });
    const res = await run({ messages: [msg({ body: CLEAR })], deps: r.deps });
    expect(clearTeams).toHaveBeenCalledWith("u-kemal");
    expect([...res.outcomes.values()][0]).toMatchObject({ intent: "clear_teams_request", action: "clear-teams", reply: "Teams cleared. I'll build new ones on match day when asked." });
    expect(r.generated).toEqual([]);
  });

  it("a clear that is not addressed (no mention flag, not a reply to MatchTime) clears nothing", async () => {
    const { model } = stubModel({ [CLEAR]: teamsFacts({ action: "clear" }) });
    const clearTeams = vi.fn();
    const r = recorder(model, squadWorld(), { clearTeams });
    const res = await run({ messages: [msg({ body: CLEAR, taggedExplicitly: false })], deps: r.deps });
    expect(clearTeams).not.toHaveBeenCalled();
    expect(res.ownedIds.size).toBe(0);
  });

  it("a build needs the tag too (Kemal, 2026-10-30): a generate not addressed builds nothing", async () => {
    const { model } = stubModel({ [GEN]: teamsFacts() });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: GEN, taggedExplicitly: false })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect(res.ownedIds.size).toBe(0);
  });
});

// ── Round 3 of the review of #574: one who-is-who call, team-sheet guests ──

describe("who-is-who in a team batch", () => {
  const GEN2 = "@Match Time generate the teams with Elvin";
  const SWAP2 = "@Match Time swap Elvin with Gus";
  function spyPicker() {
    const calls: WhoRequest[] = [];
    const fn: PersonPicker = async (req) => {
      calls.push(req);
      const picks = new Map<string, Map<string, PersonPick>>();
      for (const m of req.messages)
        picks.set(m.id, new Map(m.refs.map((r) => [r, r === "Gus" ? ({ kind: "member", userId: "u-gus" } as PersonPick) : ({ kind: "member", userId: "u-elvin" } as PersonPick)])));
      return { picks, usage: null, degradations: [] };
    };
    return { fn, calls };
  }
  const withGuest = (): SquadState => {
    const s = squadWorld();
    return { ...s, rows: [...s.rows, { userId: "u-gus", status: "CONFIRMED", position: 99 }], rowNames: { "u-gus": "Gus Guest" }, teams: [...s.teams, { userId: "u-gus", team: "RED" }] };
  };

  it("a generate and a swap in one window ask who-is-who ONCE", async () => {
    const { model } = stubModel({ [GEN2]: teamsFacts({ includeRefs: ["Elvin"] }), [SWAP2]: teamsFacts({ action: "swap", moves: ["Elvin", "Gus"] }) });
    const p = spyPicker();
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "done", logReason: "x" }));
    const r = recorder(model, withGuest(), { applySwap, identify: p.fn });
    await run({ messages: [msg({ waMessageId: "wa-gen", body: GEN2 }), msg({ waMessageId: "wa-swap", body: SWAP2 })], deps: r.deps });
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0].messages.map((m) => m.id).sort()).toEqual(["wa-gen", "wa-swap"]);
    expect(applySwap).toHaveBeenCalledTimes(1);
  });

  it("a guest on the team sheet who is no club member is shown, and can be swapped", async () => {
    const { model } = stubModel({ [SWAP2]: teamsFacts({ action: "swap", moves: ["Elvin", "Gus"] }) });
    const p = spyPicker();
    const applySwap = vi.fn(async () => ({ kind: "applied" as const, reply: "done", logReason: "x" }));
    const r = recorder(model, withGuest(), { applySwap, identify: p.fn });
    await run({ messages: [msg({ waMessageId: "wa-swap", body: SWAP2 })], deps: r.deps });
    expect(p.calls[0].roster.find((m) => m.userId === "u-gus")).toMatchObject({ name: "Gus Guest" });
    const people = (applySwap.mock.calls[0] as unknown as [{ people: Map<string, PersonPick> }])[0].people;
    expect(people.get("Gus")).toEqual({ kind: "member", userId: "u-gus" });
  });
});

// ── A form note (Sutton FC, 2026-11-10) ─────────────────────────────────
//
// "@Match Time reduce my strength for this match as I am quite tired." was
// read as a settings change and answered with the settings page. The rating
// adjuster already reads the week's chat when the teams are made, so the
// message itself does what was asked; MatchTime only says it is noted, and
// says the teams will weigh it only when MatchTime makes them.

describe("a form note: how a player will play in this match", () => {
  const TIRED = "@Match Time reduce my strength for this match as I am quite tired.";

  it("teamActionOf reads `form` as its own action, never a build", () => {
    const base = { kind: "teams" as const, includeRefs: [], teamNames: null, swaps: [], moves: [], pairings: [], swapSides: false };
    expect(teamActionOf({ ...base, action: "form" })).toBe("form");
  });

  it("addressed, teams not made yet: noted for when the teams are made; nothing built", async () => {
    const { model } = stubModel({ [TIRED]: teamsFacts({ action: "form", toMatchTime: true }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: TIRED })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect(r.confirmed).toEqual([]);
    expect(res.ownedIds.has(`wa-${TIRED.slice(0, 14)}`)).toBe(true);
    expect([...res.outcomes.values()][0]).toMatchObject({
      intent: "form_note",
      action: "reply",
      reply: "Noted: I'll take it into account when the teams are made, for this match only.",
      teamsGenerated: false,
    });
    expect([...res.outcomes.values()][0].reply).not.toMatch(/settings/);
  });

  it("the teams are already made: says it counts if they are made again", async () => {
    const { model } = stubModel({ [TIRED]: teamsFacts({ action: "form", toMatchTime: true }) });
    const r = recorder(model, squadWorld({ teams: { kemal: "RED", elvin: "YELLOW" } }));
    const res = await run({ messages: [msg({ body: TIRED })], deps: r.deps });
    expect(r.generated).toEqual([]);
    expect([...res.outcomes.values()][0].reply).toBe(
      "Noted. The teams for this match are already made, so I'll take it into account if they are made again.",
    );
  });

  it("no match to make teams for: a plain acknowledgement, nothing about the teams", async () => {
    const { model } = stubModel({ [TIRED]: teamsFacts({ action: "form", toMatchTime: true }) });
    const r = recorder(model, squadWorld({ noMatch: true }));
    const res = await run({ messages: [msg({ body: TIRED })], deps: r.deps });
    expect([...res.outcomes.values()][0].reply).toBe("Noted.");
  });

  it("in Turkish", async () => {
    const TR = "@Match Time bugün çok yorgunum, bu maç için gücümü düşür";
    const { model } = stubModel({ [TR]: teamsFacts({ action: "form", toMatchTime: true }) });
    const r = recorder(model, squadWorld({ features: { language: "tr" } }));
    const res = await run({ messages: [msg({ body: TR })], deps: r.deps });
    expect([...res.outcomes.values()][0].reply).toBe("Not aldım: takımlar kurulurken bunu dikkate alacağım, sadece bu maç için.");
  });

  it("not addressed to MatchTime: owned by nobody here, nothing said", async () => {
    const { model } = stubModel({ [TIRED]: teamsFacts({ action: "form", toMatchTime: true }) });
    const r = recorder(model, squadWorld());
    const res = await run({ messages: [msg({ body: TIRED, taggedExplicitly: false })], deps: r.deps });
    expect(res.ownedIds.size).toBe(0);
  });

  it("a club whose teams MatchTime does not make hears nothing about the teams", async () => {
    const { model, calls } = stubModel({ [TIRED]: teamsFacts({ action: "form", toMatchTime: true }) });
    const r = recorder(model, squadWorld(), { loadFeatures: async () => ({ ...FEATURES_ON, teamBalancing: false }) });
    const res = await run({ messages: [msg({ body: TIRED })], deps: r.deps });
    expect(calls).toEqual([]);
    expect([...res.outcomes.values()][0].reply).toBeNull();
  });
});

// ── The amount, said and stored (Kemal, 2026-11-10) ──────────────────
//
// "It would be nice if it tells explicitly how much rating adjustment it
// made (not giving the final rating) so if I don't like it, I can get it
// amended further." The extractor's `form` carries who and how much; the
// batch stores what the sender may set (`form-note-rules.ts`) and says it.

describe("a form note's amount, stored and said", () => {
  const TIRED = "@Match Time reduce my strength for this match as I am quite tired.";
  const TOM_KNEE = "@Match Time Elvin has a bad knee, go easy on him";
  const MAKE_IT = "@Match Time make it -1";
  const tuesday = (over: WorldOpts = {}): SquadState => ({ ...squadWorld(over), matchDayName: "Tuesday" });
  function memory() {
    const rows = new Map<string, { delta: number; reason: string; setByUserId: string | null; sourceMessageId: string | null }>();
    const store = {
      async save(n: { matchId: string; userId: string; delta: number; reason: string; setByUserId: string | null; sourceMessageId: string | null }) {
        const key = `${n.matchId}:${n.userId}`;
        const before = rows.get(key);
        const reason = n.reason || before?.reason || "";
        rows.set(key, { delta: n.delta, reason, setByUserId: n.setByUserId, sourceMessageId: n.sourceMessageId });
        return { existed: !!before, reason };
      },
    };
    return { rows, store };
  }
  const elvinPicker: PersonPicker = async (req) => ({
    picks: new Map(req.messages.map((m) => [m.id, new Map(m.refs.map((r) => [r, { kind: "member", userId: "u-elvin" } as PersonPick]))])),
    usage: null,
    degradations: [],
  });

  it("a player about themselves: the amount stored for the next match and said, no rating", async () => {
    const { model } = stubModel({ [TIRED]: teamsFacts({ action: "form", toMatchTime: true, form: [{ personRef: "me", delta: -0.5, reason: "tired" }] }) });
    const m = memory();
    const r = recorder(model, tuesday(), { formNotes: m.store });
    const res = await run({ messages: [msg({ body: TIRED, senderUserId: "u-sait", senderName: fullName("sait") })], deps: r.deps });
    const o = [...res.outcomes.values()][0];
    expect(o).toMatchObject({ intent: "form_note", action: "form-note-stored" });
    expect(o.reply).toBe("Noted: -0.5 for Sait Demir (tired) in Tuesday's game. Want a different amount? Tag me, e.g. make it -1.");
    expect(m.rows.get("match-1:u-sait")).toEqual({ delta: -0.5, reason: "tired", setByUserId: "u-sait", sourceMessageId: `wa-${TIRED.slice(0, 14)}` });
    expect(r.generated).toEqual([]);
  });

  it("amended in a reply: 'make it -1' changes the stored amount", async () => {
    const { model } = stubModel({ [MAKE_IT]: teamsFacts({ action: "form", toMatchTime: true, form: [{ personRef: "me", delta: -1, reason: "" }] }) });
    const m = memory();
    m.rows.set("match-1:u-sait", { delta: -0.5, reason: "tired", setByUserId: "u-sait", sourceMessageId: "wa-x" });
    const r = recorder(model, tuesday(), { formNotes: m.store });
    const res = await run({ messages: [msg({ body: MAKE_IT, senderUserId: "u-sait", senderName: fullName("sait"), repliesToMatchTime: true })], deps: r.deps });
    expect([...res.outcomes.values()][0].reply).toBe("Changed: -1 for Sait Demir (tired) in Tuesday's game.");
    expect(m.rows.get("match-1:u-sait")!.delta).toBe(-1);
  });

  it("an organiser about another player: stored for that player, named by who-is-who", async () => {
    const { model } = stubModel({ [TOM_KNEE]: teamsFacts({ action: "form", toMatchTime: true, form: [{ personRef: "Elvin", delta: -1, reason: "bad knee" }] }) });
    const m = memory();
    const r = recorder(model, tuesday(), { formNotes: m.store, identify: elvinPicker });
    // Kemal is an organiser in the fixture world.
    const res = await run({ messages: [msg({ body: TOM_KNEE })], deps: r.deps });
    expect([...res.outcomes.values()][0].reply).toBe(
      "Noted: -1 for Elvin Aliyev (bad knee) in Tuesday's game. Want a different amount? Tag me, e.g. make it -0.5.",
    );
    expect(m.rows.get("match-1:u-elvin")).toMatchObject({ delta: -1, setByUserId: "u-kemal" });
  });

  it("a player about another player: acknowledged, nothing stored (the adjuster reads it from the chat)", async () => {
    const { model } = stubModel({ [TOM_KNEE]: teamsFacts({ action: "form", toMatchTime: true, form: [{ personRef: "Elvin", delta: -1, reason: "bad knee" }] }) });
    const m = memory();
    const r = recorder(model, tuesday(), { formNotes: m.store, identify: elvinPicker });
    const res = await run({ messages: [msg({ body: TOM_KNEE, senderUserId: "u-sait", senderName: fullName("sait") })], deps: r.deps });
    expect([...res.outcomes.values()][0]).toMatchObject({
      action: "reply",
      reply: "Noted: I'll take it into account when the teams are made, for this match only.",
    });
    expect(m.rows.size).toBe(0);
  });

  it("teams already made, in Turkish: the amount, and that it counts if they are made again", async () => {
    const { model } = stubModel({ [TIRED]: teamsFacts({ action: "form", toMatchTime: true, form: [{ personRef: "me", delta: -0.5, reason: "yorgun" }] }) });
    const m = memory();
    const r = recorder(model, { ...tuesday({ teams: { kemal: "RED", elvin: "YELLOW" }, features: { language: "tr" } }), matchDayName: "Salı" }, { formNotes: m.store });
    const res = await run({ messages: [msg({ body: TIRED, senderUserId: "u-sait", senderName: fullName("sait") })], deps: r.deps });
    expect([...res.outcomes.values()][0].reply).toBe(
      'Not aldım: Salı maçında Sait Demir için -0,5 (yorgun). Takımlar zaten kuruldu; yeniden kurulursa geçerli olur. Farklı bir miktar mı istersiniz? Beni etiketleyip yazın, örneğin "-1 yap".',
    );
  });
});
