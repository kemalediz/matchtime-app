/**
 * An organiser's message in the admin group, read by the SHARED pipeline
 * (2026-10-16): the real gate, router parser and teams extractor parser,
 * with a STUBBED model behind each (it says what the model would have
 * said). Every owner behind a route is mocked at its module boundary; what
 * is under test is the routing, the context the router is shown, and the
 * safe-YES rule wired to real proposals. No database, no real model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_NO_ACTION_WHY } from "../admin-ops-engine-batch";
import { SCORE_NOT_READ_WHY } from "../admin-group-understand";
import type { ModelRequest, PipelineModel } from "../pipeline/llm";
import type { HqLogRow } from "../admin-group-log";
import type { StoredAsk } from "../refused-ask-retry";
import { asShortIds } from "../pipeline/__tests__/router-ids";

const dbMock = vi.hoisted(() => ({
  adminTeamProposal: { findFirst: vi.fn() },
  adminSquadProposal: { findFirst: vi.fn() },
  match: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  // A game's kickoff moved from HQ (2026-11-10): the real door and mover.
  activity: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  tentativeAvailability: { updateMany: vi.fn() },
  poolOffer: { updateMany: vi.fn() },
  $transaction: vi.fn(),
  membership: { findMany: vi.fn(), findFirst: vi.fn() },
  // What an HQ reply quotes, by its WhatsApp id (slice S4).
  sentNotification: { findMany: vi.fn() },
  botJob: { findMany: vi.fn() },
  adminGroupMessage: { findMany: vi.fn(), updateMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));
const quietWords = vi.hoisted(() => ({ applyQuietHoursWords: vi.fn() }));
vi.mock("@/lib/quiet-hours-words", () => quietWords);
const rangeWords = vi.hoisted(() => ({ applyPlayerRangeWords: vi.fn() }));
vi.mock("@/lib/player-range-words", () => rangeWords);
const switchWords = vi.hoisted(() => ({ applySwitchFormatWords: vi.fn() }));
vi.mock("@/lib/format-switch-words", () => switchWords);
const hqLog = vi.hoisted(() => ({
  hqLogSince: vi.fn(),
  recordMatchTimeQuestion: vi.fn(),
  recordMatchTimeLine: vi.fn(),
  NOT_HERE_ID_PREFIX: "mt:said:not-here:",
  teamsAskRef: (id: string) => `teams:${id}`,
  listAskRef: (id: string) => `list:${id}`,
}));
vi.mock("@/lib/admin-group-log", () => hqLog);
vi.mock("@/lib/ai-budget", () => ({
  withOrgAiBudget: (_k: string, fn: () => Promise<unknown>) => fn(),
  getAiBudgetStatus: vi.fn(async () => ({ capped: false })),
}));
const squad = vi.hoisted(() => ({ handleAdminSquadChange: vi.fn(), nameMentions: vi.fn(async (_o: string, text: string) => text) }));
vi.mock("@/lib/admin-group-squad-change", () => squad);
const teams = vi.hoisted(() => ({
  answerTeamsYes: vi.fn(),
  handleTeamCommand: vi.fn(),
  setAsideTeamProposal: vi.fn(),
  compareQuotedSheet: vi.fn(),
  replaceOnPlayedGame: vi.fn(),
}));
vi.mock("@/lib/team-proposal", () => teams);
// The team sheets MatchTime posted (2026-10-30): none quoted by default.
const sheetHistory = vi.hoisted(() => ({ quotedTeamSheet: vi.fn() }));
vi.mock("@/lib/team-sheet-history", () => sheetHistory);
// The HQ squad reader (2026-10-30), HQ's one model door for who plays: by
// default it reads a change (Tom out), as the engine's facts.
const paste = vi.hoisted(() => ({ answerSquadPasteYes: vi.fn(), readHqSquad: vi.fn(), proposeSquadPaste: vi.fn(), changedListNotice: vi.fn(async () => null) }));
const CHANGE = { kind: "change", changes: [{ name: "Tom", userId: "u-tom", to: "out", replaces: "" }], alsoAsks: false };
const read = (reading: unknown) => ({ reading, ctx: { orgId: "org-fnf", game: null, members: [], squad: { playing: [], bench: [] }, teams: null }, match: null });
vi.mock("@/lib/admin-group-paste", () => paste);
const graphics = vi.hoisted(() => ({ answerGraphicRequest: vi.fn() }));
vi.mock("@/lib/admin-group-graphics", () => graphics);
const groupAsk = vi.hoisted(() => ({ askPlayersGroup: vi.fn() }));
vi.mock("@/lib/admin-group-ask-group", () => groupAsk);
const hqQuestion = vi.hoisted(() => ({ answerHqQuestion: vi.fn() }));
vi.mock("@/lib/admin-group-question", () => hqQuestion);
// A partner club's ask waiting for this club's YES (cross-club ask, S2).
// None by default; the #297 cases below set one.
const partnerAsk = vi.hoisted(() => ({
  partnerAsksAwaitingApproval: vi.fn().mockResolvedValue([]),
  answerPartnerAskYes: vi.fn(),
  answerClosedPartnerAskYes: vi.fn().mockResolvedValue(null),
  partnerAskRef: (id: string) => `xask:${id}`,
  parsePartnerAskRef: (ref: string) => (ref.startsWith("xask:") ? ref.slice(5) : null),
  // Open asks follow a moved kickoff (activity-kickoff-move.ts, 2026-11-10).
  asksFollowMovedKickoff: vi.fn(async () => 0),
}));
vi.mock("@/lib/partner-ask", () => partnerAsk);
// Free places (2026-10-16): the owner behind admin_ops' fee_waiver.
const feeWaiver = vi.hoisted(() => ({
  proposeFeeFreeInHq: vi.fn(),
  answerFeeProposalYes: vi.fn(),
  feeProposalsAwaiting: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/fee-waiver", () => feeWaiver);
// A partner-club pairing waiting for this club's owner (2026-10-21). None
// by default; the pairing cases below set one.
const pairing = vi.hoisted(() => ({
  pairingsAwaitingOwner: vi.fn().mockResolvedValue([]),
  answerPairingInHq: vi.fn(),
}));
vi.mock("@/lib/pairing-reply", () => pairing);
// The score in HQ (2026-10-16): nothing waiting and no override by default.
const hqScore = vi.hoisted(() => ({ answerHqScore: vi.fn(), hqScoreRouting: vi.fn() }));
vi.mock("@/lib/admin-group-score", () => hqScore);

// Partner clubs asked in an organiser's words (slice S6): none by default.
const partnerWords = vi.hoisted(() => ({
  activePartnerChoices: vi.fn().mockResolvedValue([]),
  askPartnersFromWords: vi.fn(),
}));
vi.mock("@/lib/partner-ask-words", () => partnerWords);

// The MatchTime player pool asked from HQ (local player pool L10): nothing
// waiting by default.
const hqPool = vi.hoisted(() => ({
  askPoolFromWords: vi.fn(),
  poolNoticesAwaiting: vi.fn().mockResolvedValue([]),
  joinRequestsAwaiting: vi.fn().mockResolvedValue([]),
  answerJoinRequestInHq: vi.fn(),
}));
vi.mock("@/lib/pool-ask-words", () => hqPool);

// A form note (2026-11-10): the line for a club whose teams MatchTime makes.
const formNote = vi.hoisted(() => ({ formNoteReplyFor: vi.fn() }));
vi.mock("@/lib/form-note", () => formNote);

// Cancelling a match, or putting it back on, from HQ (2026-10-22).
const matchCancel = vi.hoisted(() => ({ hqCancelOrRestore: vi.fn() }));
vi.mock("@/lib/match-cancel", () => matchCancel);
// The monthly club's coming-month list (2026-10-29), read by the monthly
// reader inside this door. Null: not such a list.
const monthSeedRead = vi.hoisted(() => ({ proposeMonthSeedPaste: vi.fn(async () => null as unknown) }));
vi.mock("@/lib/month-seed-read", () => monthSeedRead);
vi.mock("../month-seed-read", () => monthSeedRead);
// The monthly reader's one reading of a tagged message (2026-11-03): a list
// (the seed draft) or somebody to be put on a month. "none" by default.
const monthlyReader = vi.hoisted(() => ({
  loadMonthlyReaderContext: vi.fn(async () => ({ orgId: "org-fnf", members: [{ ref: "p1", userId: "u-admin", name: "Admin", aliases: [], organiser: true }], months: [], week: null })),
  readMonthlyMessage: vi.fn(async () => ({ kind: "none", why: "test" }) as unknown),
}));
vi.mock("@/lib/monthly-reader", () => monthlyReader);
vi.mock("../monthly-reader", () => monthlyReader);
const monthNewcomers = vi.hoisted(() => ({ applyMonthAdd: vi.fn(async () => ({ outcome: "month-add-done", replyText: "✅ Tom is on the November list", changed: true }) as unknown) }));
vi.mock("@/lib/month-newcomers", () => monthNewcomers);
vi.mock("../month-newcomers", () => monthNewcomers);
// The collector's answer to the paid-claims list (2026-10-29), read by a
// model inside this door. Null: not such an answer.
const monthPayment = vi.hoisted(() => ({ handleCollectorPaidReply: vi.fn(async () => null as unknown) }));
vi.mock("@/lib/month-payment", () => monthPayment);
vi.mock("../month-payment", () => monthPayment);

// The organisers' own teams posted untagged (2026-11-27): its own tests
// (`hq-teams-posted.test.ts`); nothing posted by default.
const posted = vi.hoisted(() => ({ readPostedTeams: vi.fn<(input: unknown) => Promise<unknown>>(async () => null) }));
vi.mock("@/lib/hq-teams-posted", () => posted);
vi.mock("../hq-teams-posted", () => posted);

import { understandAdminMessage } from "../admin-group-understand";

const NOW = new Date("2026-10-16T09:10:00Z");
const ASKED = new Date("2026-10-16T09:00:00Z");
const ORG = { id: "org-fnf", language: "en", squadMode: "weekly", benchPickMode: null };
const TEAMS_TEXT = "📝 *Proposed teams*: 21:00 at Goals\n\n*Red*:\n1. Ali Khan";

const requests: ModelRequest[] = [];
function model(answer: (req: ModelRequest) => unknown): PipelineModel {
  return {
    name: "stub",
    async complete(req) {
      requests.push(req);
      return { text: req.label === "router" ? asShortIds(JSON.stringify(answer(req)), req) : JSON.stringify(answer(req)), stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, ms: 0 };
    },
  };
}
const routeTo = (route: string) => model(() => ({ routes: [{ id: "wa-9", route }] }));
const teamsFacts = (facts: Record<string, unknown>) =>
  model(() => ({ action: "swap", includeRefs: [], teamNames: [], swaps: [], moves: [], pairings: [], sides: { red: [], yellow: [] }, toMatchTime: true, ...facts }));
const adminFacts = (facts: Record<string, unknown>) =>
  model(() => ({ action: "other", payerRef: "", count: 0, coveredRefs: [], phrase: "", note: "", lookbackMatches: 0, ...facts }));

const mtRow = (at: Date, askRef: string, text = TEAMS_TEXT): HqLogRow => ({ waMessageId: `mt:${askRef}:1`, fromMatchTime: true, senderUserId: null, text, askRef, createdAt: at });
const orgRow = (at: Date, text = "who has the bibs?"): HqLogRow => ({ waMessageId: `wa-${at.getTime()}`, fromMatchTime: false, senderUserId: "u-2", text, askRef: null, createdAt: at });

function ask(text: string, route: string, over: Partial<Parameters<typeof understandAdminMessage>[0]> = {}) {
  return understandAdminMessage({
    org: ORG,
    messageId: "wa-9",
    text,
    // Tagged by default (Kemal, 2026-10-31: HQ answers only a real tag, the
    // Pi's mention flag); the untagged cases pass `botMentioned: false`.
    botMentioned: true,
    quoted: null,
    senderUserId: "u-admin",
    organiser: true,
    senderName: "Raihan",
    sentAt: null,
    now: NOW,
    deps: { routerModel: routeTo(route) },
    ...over,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  requests.length = 0;
  feeWaiver.feeProposalsAwaiting.mockResolvedValue([]);
  pairing.pairingsAwaitingOwner.mockResolvedValue([]);
  pairing.answerPairingInHq.mockResolvedValue({ outcome: "pairing-accepted", replyText: "✅ Accepted." });
  dbMock.adminTeamProposal.findFirst.mockResolvedValue({ matchId: "m1", askedAt: ASKED, state: "proposed" });
  dbMock.match.findUnique.mockResolvedValue({ date: new Date("2026-10-16T20:00:00Z"), status: "TEAMS_GENERATED" });
  dbMock.adminSquadProposal.findFirst.mockResolvedValue(null);
  hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1")]);
  teams.answerTeamsYes.mockResolvedValue({ outcome: "teams-final", replyText: "Teams are final." });
  teams.handleTeamCommand.mockResolvedValue({ outcome: "teams-swapped", replyText: "📝 *Proposed teams* ..." });
  teams.compareQuotedSheet.mockResolvedValue("elsewhere");
  // No game just played by default: a squad change goes to the next game.
  teams.replaceOnPlayedGame.mockResolvedValue(null);
  sheetHistory.quotedTeamSheet.mockResolvedValue(null);
  paste.answerSquadPasteYes.mockResolvedValue({ outcome: "paste-applied", replyText: "Done." });
  paste.readHqSquad.mockResolvedValue(read(CHANGE));
  paste.proposeSquadPaste.mockResolvedValue({ outcome: "paste-proposed", replyText: "Adding: Bilal. Say *@Match Time YES* to apply." });
  teams.setAsideTeamProposal.mockResolvedValue(0);
  graphics.answerGraphicRequest.mockResolvedValue({ outcome: "graphic-queued", replyText: null });
  squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done: Tom out." });
  groupAsk.askPlayersGroup.mockResolvedValue({ outcome: "group-asked", replyText: "Asked in the main chat for 1 player." });
  hqQuestion.answerHqQuestion.mockResolvedValue(null);
  dbMock.membership.findMany.mockResolvedValue([{ user: { name: "Hamzah Ali" } }, { user: { name: "Raihan" } }]);
  hqScore.hqScoreRouting.mockResolvedValue({ waiting: null });
  hqScore.answerHqScore.mockResolvedValue({ outcome: "hq-score-saved", replyText: "Score saved: Yellow 7, Red 4." });
  dbMock.sentNotification.findMany.mockResolvedValue([]);
  dbMock.botJob.findMany.mockResolvedValue([]);
  dbMock.adminGroupMessage.findMany.mockResolvedValue([]);
  dbMock.adminGroupMessage.updateMany.mockResolvedValue({ count: 1 });
  dbMock.user.findMany.mockResolvedValue([]);
  dbMock.membership.findFirst.mockResolvedValue(null);
  partnerWords.activePartnerChoices.mockResolvedValue([]);
  partnerWords.askPartnersFromWords.mockResolvedValue({ outcome: "xask-words-asked", replyText: "I've asked *Sutton FC*'s organisers.", asked: 1 });
  hqPool.poolNoticesAwaiting.mockResolvedValue([]);
  hqPool.joinRequestsAwaiting.mockResolvedValue([]);
  hqPool.answerJoinRequestInHq.mockResolvedValue({ outcome: "hq-join-link-sent", replyText: "✅ Sending Sam K the players' group's invite link." });
  hqPool.askPoolFromWords.mockResolvedValue({ outcome: "hq-pool-asked", replyText: "🔎 Asking nearby players from the MatchTime player pool for 1 place on Fri 16 Oct, 20:00." });
});

// FNF HQ, 2026-10-30 23:56 UTC, after #481: the organisers were chatting
// about the match and Raihan wrote "FNF refresh needed 👀", untagged and not
// a reply. MatchTime answered "I can't do that from this group." Kemal,
// 2026-10-31: "It should get quiet for HQ unless it is tagged", then "real
// tag pls". One gate, before any model: only the Pi's real mention flag
// opens HQ. Not a reply to MatchTime without it, not the bot's name typed,
// not the model's `toMatchTime`.
describe("HQ is quiet unless MatchTime is tagged (FNF HQ 2026-10-30 23:56 UTC)", () => {
  const INCIDENT = "FNF refresh needed 👀";
  const nothingDone = () => {
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
    expect(hqLog.recordMatchTimeQuestion).not.toHaveBeenCalled();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    expect(paste.readHqSquad).not.toHaveBeenCalled();
    expect(feeWaiver.proposeFeeFreeInHq).not.toHaveBeenCalled();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    expect(graphics.answerGraphicRequest).not.toHaveBeenCalled();
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  };

  it("the incident, routed admin_ops: silent, nothing read, nothing written", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "other", toMatchTime: true }) };
    expect(await ask(INCIDENT, "admin_ops", { deps, botMentioned: false })).toBeNull();
    nothingDone();
  });

  it("the incident, routed balancer with the extractor's toMatchTime true: silent, nothing read, nothing written", async () => {
    const deps = { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "rename", toMatchTime: true }) };
    expect(await ask(INCIDENT, "balancer", { deps, botMentioned: false })).toBeNull();
    nothingDone();
  });

  it("one log line, ids only, and the row says silent", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await ask(INCIDENT, "admin_ops", { botMentioned: false });
    const lines = log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[admin-group]"));
    log.mockRestore();
    expect(lines).toEqual(["[admin-group] wa-9: not asked of MatchTime: silent"]);
    expect(dbMock.adminGroupMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { hqOutcome: "silent" } }));
  });

  it("every route and every sender, untagged: silent", async () => {
    for (const route of ["approve", "balancer", "self_att", "other_att", "ask_group", "admin_ops", "score", "question", "help", "poster", "team_sheet", "unsure", "none"]) {
      for (const who of [{}, { organiser: false, member: true, senderUserId: "u-p" }, { organiser: false, senderUserId: null }]) {
        expect(await ask(INCIDENT, route, { ...who, botMentioned: false })).toBeNull();
      }
    }
    nothingDone();
  });

  it("the bot's name typed as words, and a reply to MatchTime's own post, without the real tag: silent", async () => {
    expect(await ask("@Match Time refresh the list", "admin_ops", { botMentioned: false })).toBeNull();
    expect(await ask("refresh it", "admin_ops", { quoted: { text: TEAMS_TEXT, fromMatchTime: true }, botMentioned: false })).toBeNull();
    nothingDone();
  });

  it("the same words, tagged: read and answered as before (the one line, it cannot be done here)", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "other" }) };
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    expect((await ask(`@Match Time ${INCIDENT}`, "admin_ops", { deps }))?.replyText).toBe("I can't do that from this group.");
  });
});

// FNF HQ, Fri 27 Nov 2026: an admin wrote the night's two teams to the
// other admins, untagged. Kemal: "this group is manually doing the teams,
// not using MT". The one thing read untagged in HQ, and still silent.
describe("the organisers' own teams, posted untagged (FNF HQ 2026-11-27)", () => {
  const TEAMS = "Captains:\n\nAlamgir, Yorel, Wasim\n\nImti, Mo, Akram";

  it("an organiser's untagged message goes to the posted-teams reader; set, the outcome is kept and nothing is said", async () => {
    posted.readPostedTeams.mockResolvedValue({ outcome: "hq-teams-posted" });
    const r = await ask(TEAMS, "none", { botMentioned: false });
    expect(r).toEqual({ route: null, outcome: "hq-teams-posted", replyText: null });
    expect(posted.readPostedTeams).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", messageId: "wa-9", senderUserId: "u-admin", senderName: "Raihan", now: NOW }));
    const call = posted.readPostedTeams.mock.calls[0][0] as unknown as { body: () => Promise<string> };
    expect(await call.body()).toBe(TEAMS);
    expect(dbMock.adminGroupMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ hqOutcome: "hq-teams-posted" }) }));
    // No router call, no other reader, nothing recorded as said.
    expect(requests).toHaveLength(0);
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
    expect(hqLog.recordMatchTimeQuestion).not.toHaveBeenCalled();
  });

  it("not the teams: silent as before", async () => {
    posted.readPostedTeams.mockResolvedValue(null);
    expect(await ask("who's bringing the bibs?", "none", { botMentioned: false })).toBeNull();
    expect(posted.readPostedTeams).toHaveBeenCalledTimes(1);
    expect(dbMock.adminGroupMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { hqOutcome: "silent" } }));
  });

  it("the reader failing: silent, never heard in HQ", async () => {
    posted.readPostedTeams.mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await ask(TEAMS, "none", { botMentioned: false })).toBeNull();
    err.mockRestore();
    expect(dbMock.adminGroupMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { hqOutcome: "silent" } }));
  });

  it("a member who is not an organiser, someone MatchTime does not know, a monthly club: never read", async () => {
    expect(await ask(TEAMS, "none", { botMentioned: false, organiser: false, member: true, senderUserId: "u-p" })).toBeNull();
    expect(await ask(TEAMS, "none", { botMentioned: false, organiser: false, senderUserId: null })).toBeNull();
    expect(await ask(TEAMS, "none", { botMentioned: false, org: { ...ORG, squadMode: "monthly" } })).toBeNull();
    expect(posted.readPostedTeams).not.toHaveBeenCalled();
  });

  it("tagged: the shared pipeline, as before, not the posted-teams reader", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    await ask(`@Match Time ${TEAMS}`, "balancer", { deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "set", sides: { red: ["Alamgir"], yellow: ["Imti"] } }) } });
    expect(posted.readPostedTeams).not.toHaveBeenCalled();
    expect(teams.handleTeamCommand).toHaveBeenCalled();
  });
});

describe("what MatchTime decided is kept on the HQ row (FNF HQ 2026-10-24, \"Glazers OUT\")", () => {
  const saved = () => {
    expect(dbMock.adminGroupMessage.updateMany).toHaveBeenCalledTimes(1);
    return dbMock.adminGroupMessage.updateMany.mock.calls[0][0];
  };

  it("a tagged squad change that changed nothing: the router's route and source, and its outcome", async () => {
    squad.handleAdminSquadChange.mockResolvedValue({ handled: false, why: "not-a-squad-change" });
    expect(await ask("Glazers OUT", "other_att")).toMatchObject({ outcome: "hq-not-understood" });
    const arg = saved();
    expect(arg.where).toEqual({ orgId: ORG.id, waMessageId: "wa-9" });
    expect(arg.data.hqOutcome).toBe("hq-not-understood");
    expect(arg.data.pipelineTrace).toMatchObject({ v: 1, router: { route: "other_att", source: "model" } });
  });

  it("an untagged message (2026-10-31): \"silent\", and no router reading to keep", async () => {
    expect(await ask("Glazers OUT", "other_att", { botMentioned: false })).toBeNull();
    const arg = saved();
    expect(arg.data.hqOutcome).toBe("silent");
    expect(arg.data.pipelineTrace).toBeUndefined();
    expect(requests).toHaveLength(0);
  });

  it("an answered message: its outcome", async () => {
    await ask("Tom out", "other_att");
    expect(saved().data.hqOutcome).toBe("squad-changed");
  });

  it("what the HQ squad reader read is kept beside the router's route (2026-10-30)", async () => {
    await ask("Tom out", "other_att");
    expect(saved().data.pipelineTrace).toMatchObject({
      router: { route: "other_att" },
      hqSquadReader: { kind: "change", changes: [{ name: "Tom", userId: "u-tom", to: "out", replaces: "" }], alsoAsks: false },
    });
    paste.readHqSquad.mockResolvedValue(read({ kind: "other", why: "other" }));
    dbMock.adminGroupMessage.updateMany.mockClear();
    await ask("Mojib and Habib are in dw", "other_att");
    expect(saved().data.pipelineTrace).toMatchObject({ hqSquadReader: { kind: "other", why: "other" } });
  });

  it("the organisers' own chat: none, and silent", async () => {
    expect(await ask("who has the bibs?", "none")).toBeNull();
    const arg = saved();
    expect(arg.data.hqOutcome).toBe("silent");
    expect(arg.data.pipelineTrace.router.route).toBe("none");
  });

  it("a failed save never fails HQ", async () => {
    dbMock.adminGroupMessage.updateMany.mockRejectedValue(new Error("column does not exist"));
    expect(await ask("Tom out", "other_att")).toMatchObject({ outcome: "squad-changed" });
  });
});

describe("the router is the players' group's router, shown the organisers' context", () => {
  it("the message goes under the organisers' header with what is waiting, the reply and recent chat", async () => {
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    await ask("yes", "approve", { quoted: { text: "shall we start at 8?", fromMatchTime: false } });
    const user = requests[0].user;
    expect(user).toContain("ORGANISERS' GROUP. The sender is an organiser of the club.");
    expect(user).toContain("WAITING: approval of the proposed teams for Fri 16 Oct, asked at 10:00.");
    expect(user).toContain('THEY ARE REPLYING TO a message from a member (not identified) (when it was sent is not known):\n"shall we start at 8?"\n[m1] Raihan: yes');
    expect(user).toMatch(/^NOW: /);
    expect(user).toContain("- a member: who has the bibs?");
    // The model is shown a short id, never the WhatsApp id.
    expect(user).toContain("[m1] Raihan: yes");
    expect(user).not.toContain("wa-9");
    expect(requests[0].system).toContain("IN THE ORGANISERS' GROUP");
  });

  // 2026-10-21: the header states what code knows about the sender, never
  // that everyone in HQ is an organiser (players are in HQ too).
  it("a member who is not an organiser is shown as one, not as an organiser", async () => {
    await ask("Naim is out", "other_att", { organiser: false, member: true, senderUserId: "u-pat", senderName: "Pat" });
    const user = requests[0].user;
    expect(user).toContain("ORGANISERS' GROUP. The sender is a member of the club, not an organiser.");
    expect(user).not.toContain("The sender is an organiser");
  });
});

describe("an HQ reply is decided by the quoted message's id (quoted-reply context, slice S4, and review of #341, findings 4 and 5)", () => {
  const teamsPost = { key: "botjob-j1", kind: "admin-group-message", matchId: null, waMessageId: "true_hq@g.us_3EB0TEAMS", waStanzaId: "3EB0TEAMS", text: null, createdAt: ASKED };
  const stamped = (at: Date, stanza: string, text = TEAMS_TEXT) => ({ ...mtRow(at, "teams:m1", text), waMessageId: `mt:teams:m1:${stanza}`, waStanzaId: stanza });

  it("a YES quoting MatchTime's teams post by id approves those teams, though the Pi's copy of the words is cut and its flag missing", async () => {
    // Other chat in between: without the quote this YES would be asked about.
    hqLog.hqLogSince.mockResolvedValue([stamped(ASKED, "3EB0TEAMS"), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    dbMock.sentNotification.findMany.mockResolvedValue([teamsPost]);
    dbMock.botJob.findMany.mockResolvedValue([{ id: "j1", orgId: "org-fnf", kind: "admin-group", text: TEAMS_TEXT, sentAt: ASKED, createdAt: ASKED, matchId: "m1", aboutKey: null }]);
    dbMock.match.findMany.mockResolvedValue([{ id: "m1", date: new Date("2026-10-16T20:00:00Z"), activity: { name: "Friday 7s", orgId: "org-fnf" } }]);
    const r = await ask("YES", "approve", { quoted: { messageId: "3EB0TEAMS", text: "📝 Proposed", fromMatchTime: false } });
    expect(r?.outcome).toBe("teams-final");
    expect(requests[0].user).toContain("THEY ARE REPLYING TO MatchTime's message of Fri 16 Oct, 10:00");
  });

  it("a YES quoting an OLDER proposal (the teams changed and were proposed again) asks, and does not approve the new line-up", async () => {
    const OLD = new Date("2026-10-16T08:30:00Z");
    // The proposal was re-asked at 10:00 (ASKED); the YES quotes the 09:30 one.
    hqLog.hqLogSince.mockResolvedValue([stamped(OLD, "3EB0OLDTEAMS", `${TEAMS_TEXT}\n2. Old Line-up`), stamped(ASKED, "3EB0TEAMS")]);
    const r = await ask("YES", "approve", { quoted: { messageId: "3EB0OLDTEAMS", text: `${TEAMS_TEXT}\n2. Old Line-up`, fromMatchTime: true } });
    expect(r?.outcome).toBe("hq-confirm-asked");
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
  });

  it("the same, with no id the log knows (text fallback): the whole line must agree, so the older proposal is not mistaken for the new one", async () => {
    const OLD = new Date("2026-10-16T08:30:00Z");
    hqLog.hqLogSince.mockResolvedValue([mtRow(OLD, "teams:m1", `${TEAMS_TEXT}\n2. Old Line-up`), mtRow(ASKED, "teams:m1", `${TEAMS_TEXT}\n2. New Line-up`)]);
    const r = await ask("YES", "approve", { quoted: { text: `${TEAMS_TEXT}\n2. Old Line-up`, fromMatchTime: true } });
    expect(r?.outcome).toBe("hq-confirm-asked");
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
  });

  it("another organiser's message, found by id, is named to the router for a tagged reply; an untagged reply to it is their conversation", async () => {
    dbMock.adminGroupMessage.findMany.mockResolvedValue([
      { waMessageId: "false_hq@g.us_3EB0ORG_4478@s.whatsapp.net", waStanzaId: null, fromMatchTime: false, senderUserId: "u-2", text: "Imti is back next week", createdAt: new Date("2026-10-16T09:05:00Z") },
    ]);
    dbMock.user.findMany.mockResolvedValue([{ id: "u-2", name: "Hamzah Ali" }]);
    const quoted = { messageId: "3EB0ORG", text: "Imti is back", fromMatchTime: false };
    expect(await ask("Rafi too", "other_att", { quoted, botMentioned: false })).toBeNull();
    expect(requests).toHaveLength(0);
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    await ask("Rafi too", "other_att", { quoted });
    expect(requests[0].user).toContain('THEY ARE REPLYING TO Hamzah Ali\'s message of Fri 16 Oct, 10:05:\n"Imti is back next week"');
  });

  it("an organiser's message, found by id, whose words copy MatchTime's proposal is NOT relabelled MatchTime's: a YES to it is their conversation", async () => {
    // Hamzah pasted the proposal's text himself; Raihan replies YES to Hamzah.
    dbMock.adminGroupMessage.findMany.mockResolvedValue([
      { waMessageId: "false_hq@g.us_3EB0COPY_4478@s.whatsapp.net", waStanzaId: null, fromMatchTime: false, senderUserId: "u-2", text: TEAMS_TEXT, createdAt: new Date("2026-10-16T09:05:00Z") },
    ]);
    dbMock.user.findMany.mockResolvedValue([{ id: "u-2", name: "Hamzah Ali" }]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), { ...orgRow(new Date("2026-10-16T09:05:00Z"), TEAMS_TEXT), waMessageId: "false_hq@g.us_3EB0COPY_4478@s.whatsapp.net" }]);
    const r = await ask("YES", "approve", { quoted: { messageId: "3EB0COPY", text: TEAMS_TEXT, fromMatchTime: false } });
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    expect(r).toBeNull();
  });

  it("a failed read keeps the Pi's quote", async () => {
    dbMock.sentNotification.findMany.mockRejectedValue(new Error("db down"));
    const r = await ask("YES", "approve", { quoted: { messageId: "3EB0TEAMS", text: TEAMS_TEXT, fromMatchTime: true } });
    expect(r?.outcome).toBe("teams-final");
  });
});

describe("a partner-club pairing waiting for the owner (2026-10-21)", () => {
  const REF = "pairing:p1:org-fnf";
  const NOTICE = "🤝 MatchTime has paired *FNF* with *MT Test*: ... Club owner: reply to this message with *1* to accept or *2* to decline, or open https://x";
  const noticeRow = (at: Date) => ({ ...mtRow(at, REF, NOTICE), waMessageId: "mt:pairing:1", waStanzaId: "3EB0PAIR" });
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    pairing.pairingsAwaitingOwner.mockResolvedValue([{ ref: REF, club: "FNF", other: "MT Test", askedAt: ASKED }]);
    hqLog.hqLogSince.mockResolvedValue([noticeRow(ASKED)]);
  });

  it("the router is told what is waiting, and how the owner answers it", async () => {
    await ask("1", "approve");
    expect(requests[0].user).toContain("WAITING: the club owner's answer to pairing FNF with MT Test as partner clubs (1 or yes accepts, 2 or no declines), asked at 10:00.");
  });

  it("an untagged reply quoting the notice: silent, never read (2026-10-31, \"real tag pls\")", async () => {
    expect(await ask("1", "none", { quoted: { messageId: "3EB0PAIR", text: NOTICE, fromMatchTime: true }, botMentioned: false })).toBeNull();
    expect(pairing.answerPairingInHq).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it("a tagged reply quoting the notice is read by the pairing reader, whatever the router would say, and no router call is paid", async () => {
    const r = await ask("2", "none", { quoted: { messageId: "3EB0PAIR", text: NOTICE, fromMatchTime: true } });
    expect(pairing.answerPairingInHq).toHaveBeenCalledWith({ ref: REF, orgId: "org-fnf", text: "2", senderUserId: "u-admin", noticeText: NOTICE, noticeAt: ASKED, quoted: true, now: NOW });
    expect(r).toEqual({ route: null, outcome: "pairing-accepted", replyText: "✅ Accepted." });
    expect(requests.filter((q) => q.label === "router")).toHaveLength(0);
  });

  it("a quoted reply the reader says is not an answer: silent", async () => {
    pairing.answerPairingInHq.mockResolvedValue(null);
    expect(await ask("who are they?", "question", { quoted: { messageId: "3EB0PAIR", text: NOTICE, fromMatchTime: true } })).toBeNull();
  });

  it("an unquoted, tagged YES as the next message after the notice: the safe-YES rule hands it to the pairing reader", async () => {
    const r = await ask("yes", "approve");
    expect(pairing.answerPairingInHq).toHaveBeenCalledWith(expect.objectContaining({ ref: REF, text: "yes", quoted: false, noticeText: NOTICE }));
    expect(r?.outcome).toBe("pairing-accepted");
  });

  it("an unquoted YES after other chat: asks, naming the pairing, and nothing is accepted", async () => {
    hqLog.hqLogSince.mockResolvedValue([noticeRow(ASKED), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    const r = await ask("yes", "approve");
    expect(r?.replyText).toBe("Is that about pairing *FNF* with *MT Test*? Club owner: reply to the pairing message with *1* to accept or *2* to decline.");
    expect(pairing.answerPairingInHq).not.toHaveBeenCalled();
  });
});

describe("approve: the safe-YES rule", () => {
  it("an untagged YES, the next message or a reply to the proposal: silent, nothing approved (2026-10-31)", async () => {
    expect(await ask("looks good, go", "approve", { botMentioned: false })).toBeNull();
    expect(await ask("YES", "approve", { quoted: { text: TEAMS_TEXT, fromMatchTime: true }, botMentioned: false })).toBeNull();
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    expect(hqLog.recordMatchTimeQuestion).not.toHaveBeenCalled();
  });

  it("a tagged YES, the next message after the teams were proposed, within 15 minutes: the teams are final", async () => {
    expect(await ask("looks good, go", "approve")).toEqual({ route: "approve", outcome: "teams-final", replyText: "Teams are final." });
    expect(teams.answerTeamsYes).toHaveBeenCalledWith({ orgId: "org-fnf", lang: "en", messageId: "wa-9", senderUserId: "u-admin", now: NOW });
  });

  it("a tagged, quoted reply to the proposal: final, whatever was said in between", async () => {
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    const r = await ask("YES", "approve", { quoted: { text: TEAMS_TEXT, fromMatchTime: true } });
    expect(r?.outcome).toBe("teams-final");
  });

  it("after other chat: asks once, in the club's words, and records the question", async () => {
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    const r = await ask("yes", "approve");
    expect(r).toEqual({ route: "approve", outcome: "hq-confirm-asked", replyText: "Is that YES to the proposed teams for Fri 16 Oct?" });
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    expect(hqLog.recordMatchTimeQuestion).toHaveBeenCalledWith({ orgId: "org-fnf", askRef: "teams:m1", text: r!.replyText, now: NOW, confirm: true });
  });

  it("in Turkish", async () => {
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    const r = await ask("evet", "approve", { org: { ...ORG, language: "tr" } });
    expect(r?.replyText).toBe("Bu EVET, 16 Ekim Cuma için önerilen takımlara mı?");
  });

  it("a YES quoting another organiser: nothing", async () => {
    expect(await ask("yes", "approve", { quoted: { text: "shall we start at 8?", fromMatchTime: false } })).toBeNull();
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
  });

  it("a stale proposal (asked 3 hours ago): asks", async () => {
    hqLog.hqLogSince.mockResolvedValue([mtRow(new Date("2026-10-16T06:00:00Z"), "teams:m1")]);
    expect((await ask("yes", "approve"))?.outcome).toBe("hq-confirm-asked");
  });

  it("two items waiting: asks which", async () => {
    dbMock.adminSquadProposal.findFirst.mockResolvedValue({ waMessageId: "wa-paste", createdAt: new Date("2026-10-16T09:02:00Z") });
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), orgRow(new Date("2026-10-16T09:01:00Z")), mtRow(new Date("2026-10-16T09:02:00Z"), "list:wa-paste", "Say *@Match Time YES* to apply."), orgRow(new Date("2026-10-16T09:03:00Z"))]);
    const r = await ask("yes", "approve");
    expect(r?.replyText).toBe("Which one is that YES for: the proposed teams for Fri 16 Oct, or the pasted squad list? Reply to that message with *@Match Time YES*.");
  });

  it("the pasted list, as the last question: applied", async () => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    dbMock.adminSquadProposal.findFirst.mockResolvedValue({ waMessageId: "wa-paste", createdAt: ASKED });
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "list:wa-paste", "Adding: Bilal. Say *@Match Time YES* to apply.")]);
    expect((await ask("go ahead", "approve"))?.outcome).toBe("paste-applied");
  });

  // 2026-10-20 (Kemal): anyone who may paste a list may say YES to their own.
  describe("a member who is not an organiser and the pasted list", () => {
    const member = { senderUserId: "u-kemal", organiser: false, member: true, senderName: "Kemal" };
    const ONLY = "Only Hamzah or Raihan can do that.";
    const listWaiting = (by: string) => {
      dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
      dbMock.adminSquadProposal.findFirst.mockResolvedValue({ waMessageId: "wa-paste", createdAt: ASKED, proposedByUserId: by });
      hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "list:wa-paste", "Adding: Bilal. Say *@Match Time YES* to apply.")]);
    };

    it("their YES to the list they pasted: applied, that list only", async () => {
      listWaiting("u-kemal");
      expect((await ask("yes", "approve", member))?.outcome).toBe("paste-applied");
      expect(paste.answerSquadPasteYes).toHaveBeenCalledWith(expect.objectContaining({ senderUserId: "u-kemal", proposedBy: "u-kemal" }));
    });

    it("their YES to a list someone else pasted: the line naming who can, nothing applied", async () => {
      listWaiting("u-admin");
      expect(await ask("yes", "approve", member)).toEqual({ route: "approve", outcome: "hq-only-organisers", replyText: ONLY });
      expect(paste.answerSquadPasteYes).not.toHaveBeenCalled();
    });

    it("their YES while the teams wait: the line, the teams untouched", async () => {
      expect(await ask("yes", "approve", member)).toEqual({ route: "approve", outcome: "hq-only-organisers", replyText: ONLY });
      expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    });

    it("someone not in the club, their YES to any list: the line", async () => {
      listWaiting("u-kemal");
      expect((await ask("yes", "approve", { ...member, member: false }))?.outcome).toBe("hq-only-organisers");
      expect(paste.answerSquadPasteYes).not.toHaveBeenCalled();
    });

    it("an organiser's YES to a member's list: applied, any list", async () => {
      listWaiting("u-kemal");
      expect((await ask("yes", "approve"))?.outcome).toBe("paste-applied");
      expect(paste.answerSquadPasteYes).toHaveBeenCalledWith(expect.not.objectContaining({ proposedBy: expect.anything() }));
    });
  });

  it("teams for a game long over are not waiting", async () => {
    dbMock.match.findUnique.mockResolvedValue({ date: new Date("2026-10-15T20:00:00Z"), status: "TEAMS_GENERATED" });
    expect(await ask("yes", "approve")).toBeNull();
  });
});

describe("the other routes reach the code the rest of MatchTime uses", () => {
  it("poster and team_sheet: the graphics", async () => {
    await ask("@Match Time can you do the poster for this week", "poster");
    expect(graphics.answerGraphicRequest).toHaveBeenCalledWith({ orgId: "org-fnf", lang: "en", kind: "list", now: NOW });
    await ask("@Match Time send us the team sheet image", "team_sheet");
    expect(graphics.answerGraphicRequest).toHaveBeenLastCalledWith({ orgId: "org-fnf", lang: "en", kind: "teams", now: NOW });
  });

  it("help that the question extractor does not answer: the HQ list for this club", async () => {
    const r = await ask("@Match Time what can you do?", "help");
    expect(r?.outcome).toBe("hq-help");
    expect(r?.replyText).toContain("*MatchTime in your admin group*");
  });

  it("balancer: the shared teams extractor, then the team change", async () => {
    // The HQ squad reader reads a balancer message too (2026-11-10): teams here.
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    const r = await ask("swap Ali and Can", "balancer", { deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ moves: ["Ali", "Can"] }) } });
    expect(r?.outcome).toBe("teams-swapped");
    expect(teams.handleTeamCommand).toHaveBeenCalledWith(expect.objectContaining({
      orgId: "org-fnf",
      lang: "en",
      messageId: "wa-9",
      senderUserId: "u-admin",
      now: NOW,
      command: { kind: "change", swapSides: false, moves: ["Ali", "Can"], sides: [], together: [] },
      addressed: true,
      quotedSheet: null,
      // The message, for who-is-who to read its names in (2026-11-09).
      body: expect.any(String),
    }));
    expect(requests[1].system).toContain("moves");
  });

  // T629 (Kemal, 15 Dec 2026): making the teams is an organiser's alone,
  // in HQ as in the players' group. HQ already worked this way; pinned here.
  it("balancer, an organiser asks to make the teams: the build goes to the team command", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    const r = await ask("@Match Time make the teams", "balancer", { deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "generate" }) } });
    expect(teams.handleTeamCommand).toHaveBeenCalledWith(expect.objectContaining({ senderUserId: "u-admin", command: expect.objectContaining({ kind: "reshuffle" }) }));
    expect(r?.route).toBe("balancer");
  });

  it("balancer, a member who is not an organiser asks to make the teams: the organisers-only line, no build", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    const r = await ask("@Match Time make the teams", "balancer", {
      organiser: false,
      member: true,
      senderUserId: "u-p",
      deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "generate" }) },
    });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
  });

  it("balancer with no players the extractor could name: says which it needs", async () => {
    // The HQ squad reader reads a balancer message too (2026-11-10): teams here.
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    const r = await ask("swap them", "balancer", { deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({}) } });
    expect(r).toEqual({ route: "balancer", outcome: "teams-which-players", replyText: "Which players? For example: swap Sam and Alex, or move Sam to the other team." });
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
  });

  it("balancer read as a form note (2026-11-10): noted in one line, no team command, no 'which players?'", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    formNote.formNoteReplyFor.mockResolvedValue("Noted: I'll take it into account when the teams are made, for this match only.");
    const r = await ask("@Match Time lower my strength for this match, I'm tired", "balancer", {
      deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "form" }) },
    });
    expect(r).toEqual({
      route: "balancer",
      outcome: "form-noted",
      replyText: "Noted: I'll take it into account when the teams are made, for this match only.",
    });
    // The facts and the sender go with it: an organiser, so the amount is
    // stored for whoever it names (2026-11-10, the amount said).
    expect(formNote.formNoteReplyFor).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-fnf",
        lang: "en",
        now: NOW,
        facts: expect.objectContaining({ action: "form" }),
        sender: expect.objectContaining({ userId: "u-admin", isOrganiser: true }),
      }),
    );
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
  });

  it("a form note in a club whose teams MatchTime does not make: nothing said", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    formNote.formNoteReplyFor.mockResolvedValue(null);
    const r = await ask("@Match Time Tom's knee is bad, bear it in mind", "balancer", {
      deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "form" }) },
    });
    expect(r).toBeNull();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
  });

  it("other_att: the attendance engine, with the route the shared router gave (no second router call)", async () => {
    const r = await ask("Tom is out tonight", "other_att");
    expect(r?.outcome).toBe("squad-changed");
    expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ route: "other_att", text: "Tom is out tonight", namedBody: "Tom is out tonight" }));
    expect(requests).toHaveLength(1);
  });

  // FNF HQ, 2026-11-10: "@Match Time swap Yaseen and Wasim", Wasim on the
  // bench and no teams made. The router reads the words only and sends it
  // to the teams; the HQ squad reader, shown the squad and the teams, reads
  // a change to who plays, and that is what is done.
  describe("a swap with the bench the router sent to the teams", () => {
    const WASIM_FOR_YASEEN = {
      kind: "change",
      changes: [
        { name: "Wasim", userId: "u-wasim", to: "in", replaces: "Yaseen", replacesUserId: "u-yaseen" },
        { name: "Yaseen", userId: "u-yaseen", to: "bench", replaces: "" },
      ],
      alsoAsks: false,
    };
    const deps = { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ moves: ["Yaseen", "Wasim"] }) };

    it("the reader reads a change: the squad change, and the teams are not touched", async () => {
      paste.readHqSquad.mockResolvedValue(read(WASIM_FOR_YASEEN));
      squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done: Yaseen on the bench, Wasim in." });
      const r = await ask("@Match Time swap Yaseen and Wasim", "balancer", { deps });
      expect(r).toEqual({ route: "balancer", outcome: "squad-changed", replyText: "Done: Yaseen on the bench, Wasim in." });
      expect(paste.readHqSquad).toHaveBeenCalledWith(expect.objectContaining({ senderUserId: "u-admin", addressed: true }));
      expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ reading: WASIM_FOR_YASEEN }));
      expect(teams.handleTeamCommand).not.toHaveBeenCalled();
      // The router only: the teams extractor is never asked.
      expect(requests).toHaveLength(1);
    });

    it("the reader reads the teams: the teams handling, as before", async () => {
      paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
      const r = await ask("@Match Time swap Yaseen and Wasim", "balancer", { deps });
      expect(r?.outcome).toBe("teams-swapped");
      expect(teams.handleTeamCommand).toHaveBeenCalled();
      expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    });

    it("the reader reads something else: the teams handling, as before", async () => {
      paste.readHqSquad.mockResolvedValue(read({ kind: "other", why: "other" }));
      const r = await ask("@Match Time swap Yaseen and Wasim", "balancer", { deps });
      expect(r?.outcome).toBe("teams-swapped");
      expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    });

    it("a change nothing came of: the teams handling, rather than silence", async () => {
      paste.readHqSquad.mockResolvedValue(read(WASIM_FOR_YASEEN));
      squad.handleAdminSquadChange.mockResolvedValue({ handled: false, why: "not-a-squad-change" });
      const r = await ask("@Match Time swap Yaseen and Wasim", "balancer", { deps });
      expect(r?.outcome).toBe("teams-swapped");
    });
  });

  // Mon 9 Nov 2026, kickoff 20:15: Luca played for CJ on Bibs (Kemal,
  // 2026-11-10). The reader's change goes first to the played game's
  // line-up fix (`replaceOnPlayedGame`, which decides from the reading and
  // the game's facts); only when it is not one does the engine run on the
  // next game.
  describe("a replacement after kickoff fixes the game just played", () => {
    const LUCA_FOR_CJ = {
      kind: "change",
      changes: [
        { name: "Luca", userId: "u-luca", to: "in", replaces: "CJ", replacesUserId: "u-cj" },
        { name: "CJ", userId: "u-cj", to: "out", replaces: "" },
      ],
      alsoAsks: false,
    };

    it("a fix: the HQ reply, and the engine never runs on the next game", async () => {
      paste.readHqSquad.mockResolvedValue(read(LUCA_FOR_CJ));
      teams.replaceOnPlayedGame.mockResolvedValue({ outcome: "teams-replaced", replyText: "This is today's game at 20:15, already played." });
      const r = await ask("put Luca in for CJ on bibs", "other_att");
      expect(r).toEqual({ route: "other_att", outcome: "teams-replaced", replyText: "This is today's game at 20:15, already played." });
      expect(teams.replaceOnPlayedGame).toHaveBeenCalledWith(
        expect.objectContaining({ orgId: "org-fnf", senderUserId: "u-admin", messageId: "wa-9", now: NOW, changes: LUCA_FOR_CJ.changes, organiser: true }),
      );
      expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    });

    it("not a fix (null): the squad change goes to the engine, as before", async () => {
      const r = await ask("Tom is out tonight", "other_att");
      expect(r?.outcome).toBe("squad-changed");
      expect(teams.replaceOnPlayedGame).toHaveBeenCalledWith(expect.objectContaining({ changes: CHANGE.changes }));
      expect(squad.handleAdminSquadChange).toHaveBeenCalled();
    });

    it("a member who is not an organiser: the line naming who can change the teams, nothing else", async () => {
      paste.readHqSquad.mockResolvedValue(read(LUCA_FOR_CJ));
      teams.replaceOnPlayedGame.mockResolvedValue("organisers-only");
      const r = await ask("put Luca in for CJ on bibs", "other_att", { organiser: false, member: true, senderUserId: "u-pat", senderName: "Pat" });
      expect(r).toEqual({ route: "other_att", outcome: "hq-only-organisers", replyText: "Only Hamzah or Raihan can make the teams." });
      expect(teams.replaceOnPlayedGame).toHaveBeenCalledWith(expect.objectContaining({ organiser: false }));
      expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    });
  });

  // FNF HQ 2026-10-17 09:01: "Imti\nRafi\nAH\n\nIn". Since 2026-10-30 no
  // code reads a list of names (Kemal: "I don't want any string parsing at
  // all"): the router routes it, and the HQ squad reader reads it, one line
  // or many. Its change goes to the engine as the reader read it.
  it.each(["Imti \nRafi \nAH\n\nIn", "Yaseen \nMo\nFeroz\nAli\n\nOut", "Imti, Rafi and AH in"])(
    "an organiser's list %j: the router, then the HQ squad reader, then the engine with the reader's change",
    async (text) => {
      const r = await ask(text, "other_att");
      expect(r).toMatchObject({ route: "other_att", outcome: "squad-changed" });
      expect(requests).toHaveLength(1);
      expect(paste.readHqSquad).toHaveBeenCalledWith(expect.objectContaining({ text, senderUserId: "u-admin", addressed: true }));
      expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ route: "other_att", text, reading: CHANGE }));
    },
  );

  it("the same list routed none: nothing, and the reader is not asked (no code reads it)", async () => {
    expect(await ask("Imti \nRafi \nAH\n\nIn", "none")).toBeNull();
    expect(paste.readHqSquad).not.toHaveBeenCalled();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("read as talk, not a change: nothing changed; tagged, the question answering then one line", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "other", why: "other" }));
    expect(await ask("Mojib and Habib are in dw", "other_att", { botMentioned: false })).toBeNull();
    expect(paste.readHqSquad).not.toHaveBeenCalled();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    const r = await ask("@Match Time Imti is in the hospital", "other_att");
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    expect(r?.outcome).toBe("hq-not-understood");
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalled();
  });

  it("read as the whole squad: proposed for YES, recorded as MatchTime's question; teams waiting are set aside", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "squad", lines: [], out: [] }));
    teams.setAsideTeamProposal.mockResolvedValue(1);
    const r = await ask("1. Bilal\n2. Ali", "other_att");
    expect(r?.outcome).toBe("paste-proposed");
    expect(r?.replyText).toContain("Adding: Bilal.");
    expect(r?.replyText?.length).toBeGreaterThan("Adding: Bilal. Say *@Match Time YES* to apply.".length);
    expect(paste.proposeSquadPaste).toHaveBeenCalledWith(expect.objectContaining({ read: expect.objectContaining({ reading: { kind: "squad", lines: [], out: [] } }) }));
    expect(hqLog.recordMatchTimeQuestion).toHaveBeenCalledWith(expect.objectContaining({ askRef: expect.stringContaining("wa-9") }));
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("read as about the teams (or a list that is exactly the teams): the teams' handling", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    const r = await ask("Non Bibs\nFeroz\n\nBibs\nYorel", "other_att", { deps: { routerModel: routeTo("other_att"), extractorModel: teamsFacts({ action: "swap", swapSides: true }) } });
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    expect(r?.outcome).not.toBe("squad-changed");
    paste.readHqSquad.mockResolvedValue(read({ kind: "squad", lines: [], out: [] }));
    paste.proposeSquadPaste.mockResolvedValue("teams");
    const again = await ask("Feroz\nYorel", "other_att", { deps: { routerModel: routeTo("other_att"), extractorModel: teamsFacts({ action: "swap", swapSides: true }) } });
    expect(again?.outcome).not.toBe("paste-proposed");
  });

  it("a pasted squad as a reply to another organiser: untagged, their conversation; tagged, the list (2026-10-31)", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "squad", lines: [], out: [] }));
    const quoted = { text: "what's the list?", fromMatchTime: false };
    expect(await ask("1. Bilal\n2. Ali", "other_att", { quoted, botMentioned: false })).toBeNull();
    expect(paste.readHqSquad).not.toHaveBeenCalled();
    expect(paste.proposeSquadPaste).not.toHaveBeenCalled();
    expect((await ask("1. Bilal\n2. Ali", "other_att", { quoted }))?.outcome).toBe("paste-proposed");
  });

  it("the same list from someone who is not an organiser goes to the router as before", async () => {
    await ask("Imti \nRafi \nAH\n\nIn", "none", { organiser: false });
    expect(requests).toHaveLength(1);
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("the same list as a reply to another organiser, untagged: their conversation, silent", async () => {
    expect(await ask("Imti \nRafi \nAH\n\nIn", "none", { quoted: { text: "who's back?", fromMatchTime: false } })).toBeNull();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("tells the squad change it was addressed to MatchTime (only a tagged message gets there)", async () => {
    await ask("@Match Time Tom is out tonight", "other_att");
    expect(squad.handleAdminSquadChange).toHaveBeenLastCalledWith(expect.objectContaining({ addressed: true }));
    await ask("Tom is out tonight", "other_att", { quoted: { text: TEAMS_TEXT, fromMatchTime: true } });
    expect(squad.handleAdminSquadChange).toHaveBeenLastCalledWith(expect.objectContaining({ addressed: true }));
    squad.handleAdminSquadChange.mockClear();
    expect(await ask("Tom is out tonight", "other_att", { botMentioned: false })).toBeNull();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("tells the squad change whether the sender is an organiser", async () => {
    await ask("Tom is out tonight", "other_att");
    expect(squad.handleAdminSquadChange).toHaveBeenLastCalledWith(expect.objectContaining({ organiser: true }));
    await ask("Tom is out tonight", "other_att", { organiser: false, member: true });
    expect(squad.handleAdminSquadChange).toHaveBeenLastCalledWith(expect.objectContaining({ organiser: false }));
  });

  // FNF HQ 2026-10-24 13:47, Kemal (owner): "Glazers is out now.\n\n@Match
  // Time what is the list?" Routed other_att; the attendance extractor read
  // the OUT; nobody answered the tagged question. The extractor now says the
  // message also asks MatchTime something (its "question" side request), and
  // HQ answers it with the same question answering, after the change.
  describe("a squad change that also asks MatchTime something (FNF HQ 2026-10-24)", () => {
    const TEXT = "Glazers is out now.\n\n@Match Time what is the list?";
    const NOT_ON = "I can't find Glazers on the list for Fri 20:30, so nothing changed.";
    const LIST = "*Fri 20:30*: 17 of 18\n1. Ali";

    it("the incident: the squad line, then the answer, in one reply", async () => {
      squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-not-on-list", replyText: NOT_ON, alsoAsks: true });
      hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LIST });
      const r = await ask(TEXT, "other_att");
      expect(r).toEqual({ route: "other_att", outcome: "squad-not-on-list+hq-answered", replyText: `${NOT_ON}\n\n${LIST}` });
      expect(hqQuestion.answerHqQuestion).toHaveBeenCalledWith(expect.objectContaining({ body: TEXT }));
      // Answered after the change, so the list it prints is the new one.
      expect(hqQuestion.answerHqQuestion.mock.invocationCallOrder[0]).toBeGreaterThan(squad.handleAdminSquadChange.mock.invocationCallOrder[0]);
    });

    it("a change that says nothing: the answer alone", async () => {
      squad.handleAdminSquadChange.mockResolvedValue({ handled: false, why: "not-a-squad-change", alsoAsks: true });
      hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LIST });
      expect(await ask(TEXT, "other_att")).toEqual({ route: "other_att", outcome: "hq-answered", replyText: LIST });
    });

    it("the question answering answers nothing: the squad line alone", async () => {
      squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-not-on-list", replyText: NOT_ON, alsoAsks: true });
      hqQuestion.answerHqQuestion.mockResolvedValue(null);
      expect(await ask(TEXT, "other_att")).toEqual({ route: "other_att", outcome: "squad-not-on-list", replyText: NOT_ON });
    });

    it("untagged (2026-10-31): neither the change nor the question, nothing said", async () => {
      squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done: Tom out.", alsoAsks: true });
      expect(await ask("Tom out, who's got the bibs?", "other_att", { botMentioned: false })).toBeNull();
      expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
      expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    });

    it("no question in it: no question answering call", async () => {
      await ask("@Match Time Tom is out tonight", "other_att");
      expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    });

    it("routed unsure and addressed: the same, change then answer", async () => {
      squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done: Tom out.", alsoAsks: true });
      hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LIST });
      const r = await ask("@Match Time Tom out and the list?", "unsure");
      expect(r).toEqual({ route: "unsure", outcome: "squad-changed+hq-answered", replyText: `Done: Tom out.\n\n${LIST}` });
      expect(hqQuestion.answerHqQuestion).toHaveBeenCalledTimes(1);
      // The answer is told what the change part already did (review of #626).
      expect(hqQuestion.answerHqQuestion.mock.calls[0][0]).toMatchObject({ alsoDone: [{ text: "Done: Tom out.", done: true }] });
    });

    it("a change that did nothing is told as answered, not done (review of #626)", async () => {
      squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-not-on-list", replyText: NOT_ON, alsoAsks: true });
      hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LIST });
      await ask(TEXT, "other_att");
      expect(hqQuestion.answerHqQuestion.mock.calls[0][0]).toMatchObject({ alsoDone: [{ text: NOT_ON, done: false }] });
    });
  });

  it("a monthly club: no weekly squad or team change, one line instead", async () => {
    const r = await ask("Tom is out tonight", "other_att", { org: { ...ORG, squadMode: "monthly" } });
    expect(r?.outcome).toBe("hq-not-here");
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it.each(["admin_ops"])("%s: clearly for MatchTime but not done from HQ, and the unified answer gives nothing: one line, never silent", async (route) => {
    const deps = { routerModel: routeTo(route), extractorModel: adminFacts({ action: "other" }) };
    expect((await ask("@Match Time who has paid?", route, { deps }))?.replyText).toBe("I can't do that from this group.");
    expect(feeWaiver.proposeFeeFreeInHq).not.toHaveBeenCalled();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    // The unified answer is asked first (a dead end, 2026-11-17); with no
    // answer from it the one line stands.
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalledTimes(1);
  });

  it("ask_group: the players' group is asked for a player, HQ hears one line (the extractor said the club's own group)", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: adminFacts({ action: "recruit", playersFrom: "club", toMatchTime: true }) };
    const r = await ask("@Match Time ask in the group if anyone is available", "ask_group", { deps });
    expect(r).toEqual({ route: "ask_group", outcome: "group-asked", replyText: "Asked in the main chat for 1 player." });
    expect(groupAsk.askPlayersGroup).toHaveBeenCalledWith({ orgId: "org-fnf", lang: "en", messageId: "wa-9", now: NOW });
    expect(requests.map((q) => q.label)).toEqual(["router", "extractor:admin"]);
  });

  it("ask_group in a monthly club: no weekly squad to ask for, one line", async () => {
    const r = await ask("gruba sor, oynayabilecek var mı", "ask_group", { org: { ...ORG, squadMode: "monthly" } });
    expect(r?.outcome).toBe("hq-not-here");
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
  });

  it.each(["none", "offer", "unsure"])("%s, untagged: the organisers' own conversation, silent", async (route) => {
    expect(await ask("who is bringing the bibs?", route, { botMentioned: false })).toBeNull();
  });

  it.each(["none", "offer"])("%s, tagged: still nothing", async (route) => {
    expect(await ask("@Match Time who is bringing the bibs?", route)).toBeNull();
  });
});

// FNF HQ, 2026-10-16 23:49 London: "Imti Rafi AH back", a WhatsApp reply to
// ANOTHER organiser's message about next week, was routed other_att by the
// model (prod log "routed other_att by model (0 waiting, a reply)"), and HQ
// got a tick and "I don't know AH yet". A reply to another organiser, with
// no @tag, is the organisers talking to each other: nothing MatchTime does
// from it, whatever the route. The safe-YES rule and the score keep their
// own rules for a quoted message.
describe("a reply to another organiser, not tagged: the organisers' own conversation", () => {
  const fromOrganiser = { text: "We have the below out - Yaseen Mo Feroz", fromMatchTime: false };

  it.each(["other_att", "self_att", "unsure", "balancer", "ask_group", "question", "help", "admin_ops", "poster", "team_sheet"])(
    "%s: silent, nothing asked or done",
    async (route) => {
      expect(await ask("Imti Rafi AH back", route, { quoted: fromOrganiser, botMentioned: false })).toBeNull();
      expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
      expect(teams.handleTeamCommand).not.toHaveBeenCalled();
      expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
      expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
      expect(graphics.answerGraphicRequest).not.toHaveBeenCalled();
      // Not even the router is asked (2026-10-31).
      expect(requests).toHaveLength(0);
    },
  );

  it("an @tag in it: addressed to MatchTime after all, handled as usual", async () => {
    const r = await ask("@Match Time put Imti in", "other_att", { quoted: fromOrganiser });
    expect(r?.outcome).toBe("squad-changed");
    expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ addressed: true }));
  });

  it("a reply to MatchTime's own message without the tag: silent too (2026-10-31, \"real tag pls\"); with it, applied", async () => {
    const quoted = { text: TEAMS_TEXT, fromMatchTime: true };
    expect(await ask("put Imti in", "other_att", { quoted, botMentioned: false })).toBeNull();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    expect((await ask("put Imti in", "other_att", { quoted }))?.outcome).toBe("squad-changed");
  });

  it("a plain instruction in HQ, quoting nobody: silent untagged, applied tagged", async () => {
    expect(await ask("put Bilal in", "other_att", { botMentioned: false })).toBeNull();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    expect((await ask("@Match Time put Bilal in", "other_att"))?.outcome).toBe("squad-changed");
  });

  it("a scoreline replying to another organiser's question: silent untagged (2026-10-31), read tagged", async () => {
    const quoted = { text: "What was the final score!", fromMatchTime: false };
    expect(await ask("7-4", "score", { quoted, botMentioned: false })).toBeNull();
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
    expect((await ask("7-4", "score", { quoted }))?.outcome).toBe("hq-score-saved");
  });
});

// FNF, 2026-10-16 13:10 London: "@Match Time update the graphic please", a
// WhatsApp reply to MatchTime's own "Team change" message, came back from
// the router as `unsure`, and HQ treated `unsure` as the organisers' own
// conversation: no graphic, no reply, nothing. A message addressed to
// MatchTime (an @tag, or a reply to MatchTime's own message) is never met
// with silence. `unsure` goes to the attendance engine, as in the players'
// group; when that owns nothing, one line says so.
describe("unsure, addressed to MatchTime: never silent", () => {
  const NOT_UNDERSTOOD = "I didn't catch what you'd like me to do.";
  const changeMsg = { text: "🔄 *Team change*: Naim replaces Uncle Najib on Red.\n\n✅ *Final teams*: 20:30 at Harris Merton", fromMatchTime: true };

  beforeEach(() => {
    squad.handleAdminSquadChange.mockResolvedValue({ handled: false, why: "not-a-squad-change" });
  });

  it("the incident: a tagged reply to MatchTime's team change that the router called unsure gets one line", async () => {
    const r = await ask("@Match Time update the graphic please", "unsure", { quoted: changeMsg });
    expect(r).toEqual({ route: "unsure", outcome: "hq-not-understood", replyText: NOT_UNDERSTOOD });
    // The attendance engine was asked first, with the route the router gave.
    expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ route: "unsure", messageId: "wa-9" }));
  });

  it("an @tag alone is enough", async () => {
    expect((await ask("@Match Time can you sort it", "unsure"))?.outcome).toBe("hq-not-understood");
  });

  it("a reply to MatchTime's own message with no real tag is not enough (2026-10-31): silent", async () => {
    expect(await ask("can you sort it", "unsure", { quoted: changeMsg, botMentioned: false })).toBeNull();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("the attendance engine owns it: its line, not the fallback", async () => {
    squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done: Uncle Najib is out, AbdulHafeez is in." });
    const r = await ask("@Match Time replace Uncle with AbdulHafeez", "unsure");
    expect(r).toEqual({ route: "unsure", outcome: "squad-changed", replyText: "Done: Uncle Najib is out, AbdulHafeez is in." });
  });

  it("in Turkish", async () => {
    const r = await ask("@Match Time şunu hallet", "unsure", { org: { ...ORG, language: "tr" } });
    expect(r?.replyText).toBe("Ne yapmamı istediğinizi anlayamadım.");
  });

  it("the bare word matchtime, no @ and no reply, is talk ABOUT MatchTime: silent, nothing asked", async () => {
    expect(await ask("Matchtime has done it according to ratings", "unsure", { botMentioned: false })).toBeNull();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("a reply to another organiser: silent", async () => {
    expect(await ask("can you sort it", "unsure", { quoted: { text: "who has the bibs?", fromMatchTime: false }, botMentioned: false })).toBeNull();
  });

  it("a monthly club: the one line, no weekly squad engine", async () => {
    const r = await ask("@Match Time can you sort it", "unsure", { org: { ...ORG, squadMode: "monthly" } });
    expect(r?.outcome).toBe("hq-not-understood");
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  // FNF HQ, 2026-10-18 13:32 London: Kemal (a player of the club) asked
  // "@Match Time what is squad now including bench?". The router's answer
  // was dropped (its id echoed wrong), the message fell back to `unsure`,
  // and HQ said "I didn't catch what you'd like me to do". A message
  // addressed to MatchTime that routes `unsure`, by the model or by a
  // fallback, is also tried as a question before that line.
  describe("the shared question answering is tried before the one line", () => {
    const SQUAD = "✅ *In (18/18)*: ...\n🪑 *Bench (1)*: Naim";
    const INCIDENT = "@Match Time what is squad now including bench?";
    const player = { senderUserId: "u-kemal", organiser: false, senderName: "Kemal" };
    const failing: PipelineModel = {
      name: "down",
      complete: async () => {
        throw new Error("529 Overloaded");
      },
    };

    beforeEach(() => {
      hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: SQUAD });
    });

    it("the incident: a player's tagged squad question the model called unsure is answered", async () => {
      const r = await ask(INCIDENT, "unsure", player);
      expect(r).toEqual({ route: "unsure", outcome: "hq-answered", replyText: SQUAD });
      expect(hqQuestion.answerHqQuestion).toHaveBeenCalledWith(expect.objectContaining({ messageId: "wa-9", body: INCIDENT, senderUserId: "u-kemal" }));
      // A player changes nothing: the attendance engine is never asked.
      expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    });

    it("the router call failed (fallback unsure): answered the same way", async () => {
      const r = await ask(INCIDENT, "unsure", { ...player, deps: { routerModel: failing } });
      expect(r).toEqual({ route: "unsure", outcome: "hq-answered", replyText: SQUAD });
    });

    it("the incident's real cause: the router is shown a short id, never the WhatsApp id, and its answer lands", async () => {
      const waId = "false_120363046757382958@g.us_AC5922E2E21D4093AAD157B03EDDADA1_89485761081551@lid";
      const shortAnswer: PipelineModel = {
        name: "answers m1",
        async complete(req) {
          requests.push(req);
          return { text: '{"routes":[{"id":"[m1]","route":"question"}]}', stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, ms: 0 };
        },
      };
      const r = await ask(INCIDENT, "question", { ...player, messageId: waId, deps: { routerModel: shortAnswer } });
      expect(r).toEqual({ route: "question", outcome: "hq-answered", replyText: SQUAD });
      expect(requests[0].user).toContain("[m1] Kemal: @Match Time what is squad now including bench?");
      expect(requests[0].user).not.toContain(waId);
    });

    it("an organiser: the attendance engine first, then the question", async () => {
      const r = await ask(INCIDENT, "unsure");
      expect(r?.outcome).toBe("hq-answered");
      expect(squad.handleAdminSquadChange).toHaveBeenCalled();
      expect(squad.handleAdminSquadChange.mock.invocationCallOrder[0]).toBeLessThan(hqQuestion.answerHqQuestion.mock.invocationCallOrder[0]);
    });

    it("an organiser's change the engine owns is not asked as a question", async () => {
      squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done." });
      expect((await ask("@Match Time Ali in", "unsure"))?.outcome).toBe("squad-changed");
      expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    });

    it("nothing answers it: the one line, as before", async () => {
      hqQuestion.answerHqQuestion.mockResolvedValue(null);
      expect((await ask(INCIDENT, "unsure", player))?.outcome).toBe("hq-not-understood");
    });

    it("not addressed to MatchTime: silent, and no question is asked", async () => {
      expect(await ask("what is squad now including bench?", "unsure", { ...player, botMentioned: false })).toBeNull();
      expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    });

    it("the routed line carries the router's degradations, with no message text", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await ask(INCIDENT, "unsure", { ...player, deps: { routerModel: failing } });
      const routed = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes("routed unsure by fallback"));
      log.mockRestore();
      expect(routed).toMatch(/router call failed \(529 Overloaded\)/);
      expect(routed).not.toContain("squad now");
    });
  });
});

// FNF, 2026-10-16 14:29 London: Hamzah wrote "MatchTime who are the admins?"
// in HQ. The router returned `help` (Vercel: "routed help by model"), and
// `help` sent the generic HQ menu. `question` had a canned "not from this
// group" line. Both now ask the SAME question extractor and answer code the
// players' group uses (`answerHqQuestion`, `runAnswerBatch` with the
// organisers as the audience); the HQ menu stays for what that code does not
// answer on the help route.
// Since 2026-10-30 a question or help in HQ is answered only when asked of
// MatchTime (see the next describe), so these cases carry the tag.
describe("questions in HQ: the shared question answering, with the organisers' context", () => {
  const ADMINS = "👥 Admins: Hamzah and Raihan\n💷 Money collector: Hamzah\n💷 Match fee: £5 a player\n⚽ Teams ready: 10:00 on match day";

  it("the incident: routed help, the extractor reads a club question, the admins are named", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: ADMINS });
    const r = await ask("@Match Time who are the admins?", "help");
    expect(r).toEqual({ route: "help", outcome: "hq-answered", replyText: ADMINS });
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-fnf",
        lang: "en",
        messageId: "wa-9",
        body: "@Match Time who are the admins?",
        senderUserId: "u-admin",
        senderName: "Raihan",
        now: NOW,
      }),
    );
    // The HQ menu and topics are built from the club's gates (admin-group-help.ts).
    expect(hqQuestion.answerHqQuestion.mock.calls[0][0].gates).toMatchObject({ graphics: true });
  });

  it("routed question: the same path", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: "On the bench: Tom." });
    const r = await ask("@Match Time who's on the bench?", "question");
    expect(r).toEqual({ route: "question", outcome: "hq-answered", replyText: "On the bench: Tom." });
  });

  it("the recent HQ chat is the extractor's history, MatchTime's own lines as MatchTime", async () => {
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    await ask("@Match Time how many are in?", "question");
    expect(hqQuestion.answerHqQuestion.mock.calls[0][0].history).toEqual([
      { author: "MatchTime", body: TEAMS_TEXT },
      { author: null, body: "who has the bibs?" },
    ]);
  });

  it("an organiser's line in the recent HQ chat carries his roster name (Kemal, 2026-10-20)", async () => {
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    dbMock.user.findMany.mockImplementation(async (args: { where?: { id?: { in?: string[] } } }) =>
      args.where?.id?.in?.includes("u-2") ? [{ id: "u-2", name: "Hamzah Ali" }] : [],
    );
    await ask("@Match Time how many are in?", "question");
    expect(hqQuestion.answerHqQuestion.mock.calls[0][0].history).toEqual([
      { author: "MatchTime", body: TEAMS_TEXT },
      { author: "Hamzah Ali", body: "who has the bibs?" },
    ]);
  });

  it("a question nothing answers: one line, never silent", async () => {
    const r = await ask("@Match Time what's the weather like?", "question");
    expect(r).toEqual({ route: "question", outcome: "hq-not-here", replyText: "I can't do that from this group." });
  });

  it("in Turkish: the club's language reaches the answering code", async () => {
    await ask("@Match Time yöneticiler kim?", "help", { org: { ...ORG, language: "tr" } });
    expect(hqQuestion.answerHqQuestion.mock.calls[0][0].lang).toBe("tr");
  });
});

// FNF HQ, 2026-10-30 23:31 UTC: MatchTime posted "Score saved: Bibs 5, Non
// Bibs 4. Who was Man of the Match?", and twelve seconds later Raihan, an
// organiser, wrote "Who got motm" to the other organisers: no tag, not a
// reply to MatchTime. The router called it a `question`, and MatchTime
// answered with the all-time Man of the Match table, as if it had asked a
// question and answered it itself. In HQ, MatchTime speaks only when it is
// asked (Kemal, 2026-10-30): a real tag, or a reply to its own message. An
// untagged question or help there is the organisers' own talk: nothing
// asked of the answering code, nothing said, not even the one line.
describe("a question or help in HQ is answered only when asked of MatchTime (FNF HQ 2026-10-30)", () => {
  const LEADERBOARD = "Most Man of the Match wins:\n1. Naim: 1 win";

  it.each(["question", "help"])("the incident, routed %s: no tag, no reply, silent, and the answering code is never asked", async (route) => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LEADERBOARD });
    expect(await ask("Who got motm", route, { botMentioned: false })).toBeNull();
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
  });

  it.each(["question", "help"])("routed %s, nothing would answer it: still silent, no 'not from this group' line for an organiser", async (route) => {
    expect(await ask("what's the weather like?", route, { botMentioned: false })).toBeNull();
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
  });

  it("the bare word MatchTime, with no real mention, is talk about MatchTime: silent", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LEADERBOARD });
    expect(await ask("MatchTime who got motm", "question", { botMentioned: false })).toBeNull();
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
  });

  it("the same words, tagged: answered", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LEADERBOARD });
    expect(await ask("@Match Time Who got motm", "question")).toEqual({ route: "question", outcome: "hq-answered", replyText: LEADERBOARD });
  });

  it("the real mention flag alone (the Pi's rewrite missing from the words): answered", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LEADERBOARD });
    expect((await ask("Who got motm", "question", { botMentioned: true }))?.outcome).toBe("hq-answered");
  });

  it("the same words as a WhatsApp reply to MatchTime's own message: silent untagged (2026-10-31, \"real tag pls\"), answered tagged", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: LEADERBOARD });
    const quoted = { text: TEAMS_TEXT, fromMatchTime: true };
    expect(await ask("Who got motm", "question", { quoted, botMentioned: false })).toBeNull();
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    const r = await ask("Who got motm", "question", { quoted });
    expect(r).toEqual({ route: "question", outcome: "hq-answered", replyText: LEADERBOARD });
  });

  it("help, tagged, that the answering code does not answer: the HQ menu", async () => {
    const r = await ask("@Match Time what can you do?", "help");
    expect(r?.outcome).toBe("hq-help");
  });
});

// "Anyone in that group should be able to ask questions" (Kemal,
// 2026-10-16). A sender who is not an owner or admin of the club (a
// player, someone MatchTime does not know) is read by the same router. A
// question, help and the graphics are answered for them as for an
// organiser; anything that changes the club is the organisers' alone. A
// non-organiser who clearly asks MatchTime (an @tag, or a reply to its own
// message) to change something is told, once, who can; their chat stays
// silent, as an organiser's does.
describe("a sender who is not an organiser", () => {
  // Not a member of the club either (`member` unset): who plays is open to
  // the club's members only (2026-10-20, see the next describe).
  const player = (over: Partial<Parameters<typeof understandAdminMessage>[0]> = {}) => ({
    senderUserId: "u-kemal",
    organiser: false,
    senderName: "Kemal",
    ...over,
  });

  it("the incident: Kemal, a player, asks who the admins are and is answered by the shared question code", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: "👥 Admins: Hamzah and Raihan" });
    const r = await ask("@Match Time Who are are admins?", "question", player());
    expect(r).toEqual({ route: "question", outcome: "hq-answered", replyText: "👥 Admins: Hamzah and Raihan" });
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalledWith(expect.objectContaining({ senderUserId: "u-kemal", senderName: "Kemal" }));
  });

  it("someone MatchTime does not know: answered, with no sender", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: "On the bench: Tom." });
    const r = await ask("@Match Time who's on the bench?", "question", player({ senderUserId: null, senderName: null }));
    expect(r?.outcome).toBe("hq-answered");
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalledWith(expect.objectContaining({ senderUserId: null, senderName: null }));
  });

  it("help: the HQ menu, as for an organiser", async () => {
    const r = await ask("@Match Time what can you do?", "help", player());
    expect(r?.outcome).toBe("hq-help");
    expect(r?.replyText).toContain("*MatchTime in your admin group*");
  });

  it("a graphic: anyone may ask for one", async () => {
    expect((await ask("@Match Time send the team sheet", "team_sheet", player()))?.outcome).toBe("graphic-queued");
    expect(graphics.answerGraphicRequest).toHaveBeenCalled();
  });

  it("a question nothing answers, not addressed to MatchTime: silent (their own chat)", async () => {
    expect(await ask("what's the weather like?", "question", player({ botMentioned: false }))).toBeNull();
  });

  it("a question nothing answers, tagged: the one line, as for an organiser", async () => {
    expect((await ask("@Match Time what's the weather like?", "question", player()))?.outcome).toBe("hq-not-here");
  });

  // The line names what was asked, from the route (2026-11-08): never
  // "change that" for a request for players.
  it.each([
    ["@Match Time swap Maj and Kieran", "balancer", "Only Hamzah or Raihan can make the teams."],
    ["@Match Time Naim IN", "other_att", "Only Hamzah or Raihan can do that."],
    ["@Match Time I'm in", "self_att", "Only Hamzah or Raihan can do that."],
    ["@Match Time ask the group for a player", "ask_group", "Only Hamzah or Raihan can ask for players."],
    ["@Match Time yes", "approve", "Only Hamzah or Raihan can do that."],
  ])("%s (%s): not done, one line naming who can and what", async (text, route, line) => {
    const r = await ask(text, route, player());
    expect(r).toEqual({ route, outcome: "hq-only-organisers", replyText: line });
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(requests.length).toBe(1); // the router only: no extractor call for a change they cannot make
  });

  it("a Turkish club: the same line, in Turkish, naming what was asked", async () => {
    const r = await ask("@Match Time gruba sor, bir oyuncu lazım", "ask_group", player({ org: { ...ORG, language: "tr" } }));
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(r?.replyText).toMatch(/^Yalnızca Hamzah .*Raihan oyuncu isteyebilir\.$/);
  });

  it("a tagged reply to MatchTime's own message asking for a change: the same line", async () => {
    const r = await ask("swap Maj and Kieran", "balancer", player({ quoted: { text: TEAMS_TEXT, fromMatchTime: true } }));
    expect(r?.outcome).toBe("hq-only-organisers");
  });

  it("in Turkish, the club's organisers named in Turkish", async () => {
    const r = await ask("@Match Time Maj ile Kieran'ı değiştir", "balancer", player({ org: { ...ORG, language: "tr" } }));
    expect(r?.replyText).toBe("Takımları yalnızca Hamzah ya da Raihan kurabilir.");
  });

  it("the organisers are the club's current owners and admins", async () => {
    await ask("@Match Time swap Maj and Kieran", "balancer", player());
    expect(dbMock.membership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: "org-fnf", leftAt: null, role: { in: ["OWNER", "ADMIN"] }, guestMatchId: null } }),
    );
  });

  it.each([
    ["If you dont have anyone by later today ill play", "self_att"],
    ["shall we swap Maj and Kieran?", "none"],
    ["Matchtime has done it according to ratings", "unsure"],
  ])("their chat, not addressed to MatchTime (%s): silent", async (text, route) => {
    expect(await ask(text, route, player({ botMentioned: false }))).toBeNull();
    expect(dbMock.membership.findMany).not.toHaveBeenCalled();
  });

  // 2026-10-20 (Kemal) gave the line untagged too; since 2026-10-31 an
  // untagged message is silent whatever the router would call it.
  it.each([
    ["ask the group for a player", "ask_group"],
    ["make the fee 6 pounds", "admin_ops"],
  ])("untagged %s (%s): silent, nothing done, not even the router asked", async (text, route) => {
    expect(await ask(text, route, player({ botMentioned: false }))).toBeNull();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(requests.length).toBe(0);
  });

  // 2026-10-29, FNF HQ: a player's "Akram & maj in the same team" (17:32)
  // and "We going with these teams right?" (20:33), untagged and asked of
  // nobody, each got "Only Hamzah, Raihan, Imz or Kemal can change that."
  // Talk about the teams is theirs; only a request TO MatchTime gets the line.
  it.each([
    ["Akram & maj in the same team"],
    ["We going with these teams right?"],
    ["swap Maj and Kieran"],
  ])("untagged teams talk from a player (%s): silent, nothing read, nothing done", async (text) => {
    expect(await ask(text, "balancer", player({ botMentioned: false }))).toBeNull();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(requests.length).toBe(0);
  });

  it("tagged, and the router cannot tell what it is: the one line, never the attendance engine", async () => {
    const r = await ask("@Match Time can you sort it", "unsure", player());
    expect(r?.outcome).toBe("hq-not-understood");
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });
});

// WHO PLAYS IS OPEN TO EVERYONE IN THE CLUB IN HQ (2026-10-20, Kemal and
// FNF's admin Raihan). FNF HQ: Abdul-Hafeez, a PLAYER, wrote "Naim is out"
// and nothing happened. A member of the club, whatever their role, now
// changes attendance there exactly as an organiser does, as themselves;
// everything else that changes the club stays the organisers'.
describe("a member of the club who is not an organiser", () => {
  const member = (over: Partial<Parameters<typeof understandAdminMessage>[0]> = {}) => ({
    senderUserId: "u-ah",
    organiser: false,
    member: true,
    senderName: "Abdul-Hafeez",
    ...over,
  });

  it.each([
    ["@Match Time Naim is out", "other_att"],
    ["@Match Time Naim IN", "other_att"],
    ["@Match Time put Bilal on the bench", "other_att"],
    ["@Match Time I'm in", "self_att"],
  ])("the incident and its kin, tagged (%s, %s): the attendance engine, as the sender", async (text, route) => {
    const r = await ask(text, route, member());
    expect(r?.outcome).toBe("squad-changed");
    expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ route, text, senderUserId: "u-ah", senderName: "Abdul-Hafeez" }));
  });

  it("a list of names with IN: the router, then the reader, as an organiser's is", async () => {
    await ask("Imti \nRafi \nAH\n\nIn", "other_att", member());
    expect(requests).toHaveLength(1);
    expect(paste.readHqSquad).toHaveBeenCalledWith(expect.objectContaining({ senderUserId: "u-ah" }));
    expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ route: "other_att", senderUserId: "u-ah" }));
  });

  it("tagged, and the router cannot tell what it is: the attendance engine is tried, as for an organiser", async () => {
    await ask("@Match Time Naim not coming", "unsure", member());
    expect(squad.handleAdminSquadChange).toHaveBeenCalledWith(expect.objectContaining({ route: "unsure", senderUserId: "u-ah" }));
  });

  it("a monthly club: the one line, as for an organiser", async () => {
    const r = await ask("Naim is out", "other_att", member({ org: { ...ORG, squadMode: "monthly" } }));
    expect(r?.outcome).toBe("hq-not-here");
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it.each([
    ["@Match Time swap Maj and Kieran", "balancer", "Only Hamzah or Raihan can make the teams."],
    ["@Match Time ask the group for a player", "ask_group", "Only Hamzah or Raihan can ask for players."],
    ["@Match Time yes", "approve", "Only Hamzah or Raihan can do that."],
  ])("%s (%s): still the organisers', one line naming who can and what", async (text, route, line) => {
    // A balancer message is read by the HQ squad reader too (2026-11-10): teams here.
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    const r = await ask(text, route, member());
    expect(r).toEqual({ route, outcome: "hq-only-organisers", replyText: line });
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });
});

// Free places (2026-10-16, review of #301): "Bilal washed the bibs, he's
// free this week" routes admin_ops; the SHARED admin extractor reads
// fee_waiver, who, the day and undo; MatchTime ASKS (fee-waiver.ts
// proposeFeeFreeInHq) and an organiser's YES applies it.
describe("a free place, asked for in HQ in the organisers' own words, given on YES", () => {
  const free = (facts: Record<string, unknown> = {}) => ({
    routerModel: routeTo("admin_ops"),
    extractorModel: adminFacts({ action: "fee_waiver", coveredRefs: ["Bilal"], ...facts }),
  });
  const ASKED_TEXT = "Make Bilal Ahmed free for Fri 16 Oct? Reply YES.";
  beforeEach(() => {
    feeWaiver.proposeFeeFreeInHq.mockResolvedValue({ outcome: "fee-free-asked", replyText: ASKED_TEXT });
    feeWaiver.answerFeeProposalYes.mockResolvedValue({
      outcome: "fee-free",
      replyText: "Free place for Fri 16 Oct: Bilal Ahmed. No pay link and no reminders to pay.",
    });
    // No teams waiting in these cases, so the only question is the free place's.
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
  });

  it("an organiser, untagged (2026-10-31): silent, nothing asked, no model call", async () => {
    expect(await ask("Bilal washed the bibs, he's free this week", "admin_ops", { deps: free(), botMentioned: false })).toBeNull();
    expect(feeWaiver.proposeFeeFreeInHq).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it("an organiser, tagged: MatchTime ASKS (nothing written here), with the day and the undo flag read", async () => {
    const r = await ask("Bilal washed the bibs, he's free this week", "admin_ops", { deps: free() });
    expect(r).toEqual({ route: "admin_ops", outcome: "fee-free-asked", replyText: ASKED_TEXT });
    expect(feeWaiver.proposeFeeFreeInHq).toHaveBeenCalledWith(expect.objectContaining({
      orgId: "org-fnf",
      lang: "en",
      refs: ["Bilal"],
      undo: false,
      dayPhrase: null,
      senderUserId: "u-admin",
      messageId: "wa-9",
      now: NOW,
      body: expect.any(String),
    }));
    expect(feeWaiver.answerFeeProposalYes).not.toHaveBeenCalled();
    expect(requests).toHaveLength(2);
    expect(requests[1].system).toContain('"fee_waiver"');
  });

  it("'Bilal isn't free after all, next Friday': undo and the named day reach the proposal", async () => {
    await ask("Bilal isn't free after all next Friday", "admin_ops", { deps: free({ undo: true, matchDay: "next Friday" }) });
    expect(feeWaiver.proposeFeeFreeInHq).toHaveBeenCalledWith(expect.objectContaining({ undo: true, dayPhrase: "next Friday" }));
  });

  it("the money collector, not an admin, may ask in HQ (item 8)", async () => {
    const r = await ask("Bilal is free this week", "admin_ops", {
      deps: free(),
      org: { ...ORG, paymentHolderId: "u-col" },
      senderUserId: "u-col",
      organiser: false,
      senderName: "Colin",
    });
    expect(r?.outcome).toBe("fee-free-asked");
    expect(feeWaiver.proposeFeeFreeInHq).toHaveBeenCalledWith(expect.objectContaining({ senderUserId: "u-col" }));
  });

  it("someone in HQ who is not an organiser nor the collector, tagged: the #297 line, nothing asked", async () => {
    const r = await ask("@Match Time Bilal is free this week", "admin_ops", {
      deps: free(),
      senderUserId: "u-kemal",
      organiser: false,
      senderName: "Kemal",
    });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-only-organisers", replyText: "Only Hamzah or Raihan can do that." });
    expect(feeWaiver.proposeFeeFreeInHq).not.toHaveBeenCalled();
  });

  it("not an organiser, untagged: silent (2026-10-31; it was the line naming who can since 2026-10-20)", async () => {
    expect(await ask("Bilal is free this week", "admin_ops", { deps: free(), senderUserId: "u-kemal", organiser: false, botMentioned: false })).toBeNull();
    expect(feeWaiver.proposeFeeFreeInHq).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it("an organiser's other instruction on admin_ops: still the one line, never a free place", async () => {
    const r = await ask("@Match Time remind me on Monday", "admin_ops", { deps: free({ action: "reminder", coveredRefs: [], phrase: "on Monday" }) });
    expect(r?.outcome).toBe("hq-not-here");
    expect(feeWaiver.proposeFeeFreeInHq).not.toHaveBeenCalled();
  });

  const WAITING = { ref: "fee:fp1", kind: "fee" as const, day: "Fri 16 Oct", names: "Bilal Ahmed", undo: false, askedAt: ASKED };
  const asked = () => ({ waMessageId: "mt:fee:fp1:1", fromMatchTime: true, senderUserId: null, text: ASKED_TEXT, askRef: "fee:fp1", createdAt: ASKED });

  it("the next message is an untagged YES: silent, nothing given (2026-10-31)", async () => {
    feeWaiver.feeProposalsAwaiting.mockResolvedValue([WAITING]);
    hqLog.hqLogSince.mockResolvedValue([asked()]);
    expect(await ask("yes", "approve", { botMentioned: false })).toBeNull();
    expect(feeWaiver.answerFeeProposalYes).not.toHaveBeenCalled();
  });

  it("the next message is a tagged YES: the free place is given (the safe-YES rule)", async () => {
    feeWaiver.feeProposalsAwaiting.mockResolvedValue([WAITING]);
    hqLog.hqLogSince.mockResolvedValue([asked()]);
    const r = await ask("yes", "approve");
    expect(r).toEqual({ route: "approve", outcome: "fee-free", replyText: "Free place for Fri 16 Oct: Bilal Ahmed. No pay link and no reminders to pay." });
    expect(feeWaiver.answerFeeProposalYes).toHaveBeenCalledWith({ orgId: "org-fnf", proposalId: "fp1", userId: "u-admin", lang: "en", now: NOW });
    // The router was told what waits.
    expect(requests[0].user).toContain("WAITING: YES to give Bilal Ahmed a free place for Fri 16 Oct, asked at 10:00.");
  });

  it("a YES after other chat: asks once whether it is for the free place, nothing given", async () => {
    feeWaiver.feeProposalsAwaiting.mockResolvedValue([WAITING]);
    hqLog.hqLogSince.mockResolvedValue([asked(), orgRow(new Date("2026-10-16T09:05:00Z"))]);
    const r = await ask("yes", "approve");
    expect(r).toEqual({ route: "approve", outcome: "hq-confirm-asked", replyText: "Is that YES to the free place for Bilal Ahmed on Fri 16 Oct?" });
    expect(feeWaiver.answerFeeProposalYes).not.toHaveBeenCalled();
  });

  it("the collector's YES to the free place question is taken (item 8)", async () => {
    feeWaiver.feeProposalsAwaiting.mockResolvedValue([WAITING]);
    hqLog.hqLogSince.mockResolvedValue([asked()]);
    const r = await ask("yes", "approve", { org: { ...ORG, paymentHolderId: "u-col" }, senderUserId: "u-col", organiser: false, senderName: "Colin" });
    expect(r?.outcome).toBe("fee-free");
    expect(feeWaiver.answerFeeProposalYes).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-col" }));
  });

  it("the collector's YES to the TEAMS is not theirs to give: the #297 line", async () => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue({ matchId: "m1", askedAt: ASKED, state: "proposed" });
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1")]);
    const r = await ask("@Match Time yes", "approve", { org: { ...ORG, paymentHolderId: "u-col" }, senderUserId: "u-col", organiser: false, senderName: "Colin" });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
  });
});

// A partner club's ask in HQ and #297 (merge of main, 2026-10-16): only an
// organiser's YES posts it, and the organiser is who is recorded.
describe("a partner club's ask waiting for this club's YES", () => {
  beforeEach(() => {
    partnerAsk.partnerAsksAwaitingApproval.mockResolvedValue([
      { askId: "ask1", askedAt: ASKED, askerName: "Sutton FC", matchDate: new Date("2026-10-16T19:30:00Z") },
    ]);
    partnerAsk.answerPartnerAskYes.mockResolvedValue({ outcome: "xask-approved", replyText: "Done." });
  });

  it("a player's YES posts nothing: the one line naming who can", async () => {
    const r = await ask("@Match Time yes", "approve", { senderUserId: "u-kemal", organiser: false, senderName: "Kemal" });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(partnerAsk.answerPartnerAskYes).not.toHaveBeenCalled();
  });

  it("an organiser's YES, the next message after the question: posted, approved by that organiser", async () => {
    hqLog.hqLogSince.mockResolvedValue([
      { waMessageId: "mt:xask:ask1:1", fromMatchTime: true, senderUserId: null, text: "🤝 *Sutton FC* ask if one of your players can play", askRef: "xask:ask1", createdAt: ASKED },
    ]);
    const r = await ask("yes", "approve");
    expect(partnerAsk.answerPartnerAskYes).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", askId: "ask1", userId: "u-admin" }));
    expect(r?.outcome).toBe("xask-approved");
  });
});

// FNF HQ, 2026-11-09: Monday night vets' ask closed (their round filled)
// while its approval question still sat in HQ. A late "@Match Time YES"
// replying to it posts nothing in FNF's players' group, approves nothing
// else, and says the ask is no longer needed.
describe("a late YES to a partner club's ask that has closed", () => {
  const ASK_TEXT = "🤝 *Monday night vets* ask if 2 of your players can play for them";
  const NO_LONGER = { outcome: "xask-no-longer-needed", replyText: "No longer needed: *Monday night vets*'s ask for Mon 9 Nov has closed, so I haven't posted anything. Nothing to do." };
  beforeEach(() => {
    partnerAsk.partnerAsksAwaitingApproval.mockResolvedValue([]);
    partnerAsk.answerClosedPartnerAskYes.mockResolvedValue(NO_LONGER);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), mtRow(ASKED, "xask:ask1", ASK_TEXT)]);
  });

  it("a reply quoting the closed ask's question: 'no longer needed', the teams waiting are not approved", async () => {
    const r = await ask("@Match Time YES", "approve", { quoted: { text: ASK_TEXT, fromMatchTime: true } });
    expect(partnerAsk.answerClosedPartnerAskYes).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", askId: "ask1", lang: "en" }));
    expect(r).toEqual({ route: "approve", ...NO_LONGER });
    expect(partnerAsk.answerPartnerAskYes).not.toHaveBeenCalled();
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
  });

  it("an ask that is not closed after all (posted, declined): the YES rules decide as before", async () => {
    partnerAsk.answerClosedPartnerAskYes.mockResolvedValue(null);
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    const r = await ask("@Match Time YES", "approve", { quoted: { text: ASK_TEXT, fromMatchTime: true } });
    expect(r?.outcome).toBe("hq-nothing-waiting");
    expect(partnerAsk.answerPartnerAskYes).not.toHaveBeenCalled();
  });
});

describe("score: the players' group's score handling, with HQ's context (2026-10-16)", () => {
  it("an organiser's tagged score goes to the shared score handler; untagged, silent (2026-10-31)", async () => {
    expect(await ask("We won 5-4", "score", { botMentioned: false })).toBeNull();
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
    const r = await ask("Yellow won 7-4", "score");
    expect(r).toEqual({ route: "score", outcome: "hq-score-saved", replyText: "Score saved: Yellow 7, Red 4." });
    expect(hqScore.answerHqScore).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: "org-fnf", lang: "en", messageId: "wa-9", body: "Yellow won 7-4", senderUserId: "u-admin", organiser: true, addressed: true, now: NOW }),
    );
  });

  it("anyone else: handed over as not an organiser; a change they may not make gets the organisers' line", async () => {
    hqScore.answerHqScore.mockResolvedValue("organisers-only");
    const r = await ask("@Match Time no it was 7-5", "score", { organiser: false, senderUserId: "u-p" });
    expect(hqScore.answerHqScore).toHaveBeenCalledWith(expect.objectContaining({ organiser: false, addressed: true }));
    expect(r).toEqual({ route: "score", outcome: "hq-only-organisers", replyText: "Only Hamzah or Raihan can change the score." });
  });

  it("nothing to say: silent", async () => {
    hqScore.answerHqScore.mockResolvedValue(null);
    expect(await ask("7-4 lads", "score")).toBeNull();
  });

  it("the router is shown the score MatchTime is waiting for", async () => {
    hqScore.hqScoreRouting.mockResolvedValue({
      waiting: { kind: "result", day: "Thu 15 Oct", labels: ["Red", "Yellow"] },
    });
    await ask("Yellow won 7-4", "score");
    expect(requests[0].user).toContain("WAITING: the final score of Thu 15 Oct's match, Red against Yellow.");
  });

  it("a scoreline the router could not place (unsure) while a score is waiting: the score handling reads it", async () => {
    hqScore.hqScoreRouting.mockResolvedValue({
      waiting: { kind: "result", day: "Thu 15 Oct", labels: ["Kırmızı", "Sarı"] },
    });
    hqScore.answerHqScore.mockResolvedValue({ outcome: "hq-score-asked", replyText: "Bundan son skoru çıkaramadım." });
    const r = await ask("7-4 mü 7-5 mi emin değilim", "unsure");
    expect(r).toEqual({ route: "score", outcome: "hq-score-asked", replyText: "Bundan son skoru çıkaramadım." });
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("tagged unsure with no score waiting: never the score handling; with one waiting, the score handling reads it first, then the usual unsure path", async () => {
    paste.readHqSquad.mockResolvedValue(read({ kind: "other", why: "other" }));
    expect(await ask("7-4 mü 7-5 mi emin değilim", "unsure")).toMatchObject({ outcome: "hq-not-understood" });
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
    hqScore.hqScoreRouting.mockResolvedValue({ waiting: { kind: "result", day: "Thu 15 Oct", labels: ["Red", "Yellow"] } });
    hqScore.answerHqScore.mockResolvedValue(null);
    expect(await ask("see you at 21:00", "unsure")).toMatchObject({ outcome: "hq-not-understood" });
    expect(hqScore.answerHqScore).toHaveBeenCalledTimes(1);
  });

  it("untagged unsure while the score waits: silent, the score handling never asked (2026-10-31)", async () => {
    hqScore.hqScoreRouting.mockResolvedValue({ waiting: { kind: "result", day: "Thu 15 Oct", labels: ["Red", "Yellow"] } });
    expect(await ask("7-4", "unsure", { botMentioned: false })).toBeNull();
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
  });

  it("no code sends a message to the score from its words (2026-10-30): the router decides, with the WAITING line", async () => {
    hqScore.hqScoreRouting.mockResolvedValue({ waiting: { kind: "which-team", first: 7, second: 4, labels: ["Red", "Yellow"], askedAt: ASKED } });
    expect(await ask("Yellow", "none")).toBeNull();
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
    expect(hqScore.hqScoreRouting).toHaveBeenCalledWith(expect.not.objectContaining({ body: expect.anything() }));
  });
});

// Man of the Match picked by the organisers (2026-10-18). The live check
// showed the router calling "MoM was Naim" approve under the WAITING line.
describe("Man of the Match, where the organisers pick it", () => {
  const momWaiting = () =>
    hqScore.hqScoreRouting.mockResolvedValue({ waiting: { kind: "mom", day: "Fri 16 Oct" } });
  const nothingPending = () => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    partnerAsk.partnerAsksAwaitingApproval.mockResolvedValue([]);
    hqLog.hqLogSince.mockResolvedValue([]);
  };
  const PICK_ORG = { ...ORG, momChosenBy: "organisers" };

  it("the routing is told the organisers pick it", async () => {
    await ask("MoM was Naim", "score", { org: PICK_ORG });
    expect(hqScore.hqScoreRouting).toHaveBeenCalledWith(expect.objectContaining({ momByOrganisers: true }));
    await ask("MoM was Naim", "score");
    expect(hqScore.hqScoreRouting).toHaveBeenLastCalledWith(expect.objectContaining({ momByOrganisers: false }));
  });

  it("approve with nothing to approve, while the result waits: the score handling reads it", async () => {
    nothingPending();
    momWaiting();
    hqScore.answerHqScore.mockResolvedValue({ outcome: "hq-mom-saved", replyText: "Man of the Match: Naim Khan." });
    expect(await ask("MoM was Naim", "approve", { org: PICK_ORG })).toEqual({ route: "score", outcome: "hq-mom-saved", replyText: "Man of the Match: Naim Khan." });
  });

  it("a real YES with nothing to approve: when the score handling owns nothing, the YES rules decide, as before (silent)", async () => {
    nothingPending();
    momWaiting();
    hqScore.answerHqScore.mockResolvedValue(null);
    expect(await ask("yes", "approve", { org: PICK_ORG })).toBeNull();
    expect(hqScore.answerHqScore).toHaveBeenCalledTimes(1);
  });

  it("approve while the teams wait for a YES: the YES rules, never the score", async () => {
    momWaiting();
    expect((await ask("looks good, go", "approve", { org: PICK_ORG }))?.outcome).toBe("teams-final");
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
  });

  it("a reply quoting MatchTime's Man of the Match question, untagged: silent (2026-10-31, \"real tag pls\")", async () => {
    const asked = "Score saved: Yellow 7, Red 4. Who was Man of the Match?";
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "mom:m1", asked)]);
    expect(await ask("Mo was man of the match", "score", { org: PICK_ORG, quoted: { text: asked, fromMatchTime: true }, botMentioned: false })).toBeNull();
    expect(hqScore.answerHqScore).not.toHaveBeenCalled();
  });

  it("a tagged reply quoting MatchTime's Man of the Match question goes to the score handling, whatever the router says", async () => {
    const asked = "Score saved: Yellow 7, Red 4. Who was Man of the Match?";
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "mom:m1", asked)]);
    hqScore.answerHqScore.mockResolvedValue({ outcome: "hq-mom-saved", replyText: "Man of the Match: Naim Khan." });
    const r = await ask("Naim", "other_att", { org: PICK_ORG, quoted: { text: asked, fromMatchTime: true } });
    expect(r).toEqual({ route: "score", outcome: "hq-mom-saved", replyText: "Man of the Match: Naim Khan." });
    expect(squad.handleAdminSquadChange).not.toHaveBeenCalled();
  });

  it("the same reply in a club whose players vote: unchanged, an attendance change", async () => {
    const asked = "Score saved: Yellow 7, Red 4. Who was Man of the Match?";
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "mom:m1", asked)]);
    expect((await ask("Naim", "other_att", { quoted: { text: asked, fromMatchTime: true } }))?.outcome).toBe("squad-changed");
  });
});

describe("slice S6: an organiser asks MatchTime to ask the partner clubs", () => {
  const recruitFromPartners = (clubRef: string) =>
    adminFacts({ action: "recruit", undo: false, matchDay: "", playersFrom: "partners", clubRef, toMatchTime: true });

  const SUTTON = { partnershipId: "p1", partnerOrgId: "sutton", name: "Sutton FC" };

  it("the router's turn is the same with or without partner clubs", async () => {
    await ask("ask Sutton if anyone can play", "none");
    partnerWords.activePartnerChoices.mockResolvedValue([SUTTON]);
    await ask("ask Sutton if anyone can play", "none");
    expect(requests[1].user).toBe(requests[0].user);
  });

  it("ask_group, tagged, a club with no partner: the players' group ask; the extractor is read (L10: is it the pool?)", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: recruitFromPartners("Sutton") };
    const r = await ask("@Match Time ask Sutton if anyone can play tonight", "ask_group", { deps });
    expect(r?.outcome).toBe("group-asked");
    expect(requests.map((q) => q.label)).toEqual(["router", "extractor:admin"]);
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
  });

  it("ask_group, a partnered club, another club meant: the partner ask, not the players' group", async () => {
    partnerWords.activePartnerChoices.mockResolvedValue([SUTTON]);
    const deps = { routerModel: routeTo("ask_group"), extractorModel: recruitFromPartners("Sutton") };
    const r = await ask("ask Sutton if anyone can play tonight", "ask_group", { deps });
    expect(partnerWords.askPartnersFromWords).toHaveBeenCalledWith(expect.objectContaining({ via: "hq", clubRef: "Sutton", requestedByUserId: "u-admin" }));
    expect(r).toEqual({ route: "ask_group", outcome: "xask-words-asked", replyText: "I've asked *Sutton FC*'s organisers." });
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
  });

  it("ask_group, a partnered club, the club's own group meant: the players' group ask as before", async () => {
    partnerWords.activePartnerChoices.mockResolvedValue([SUTTON]);
    const deps = { routerModel: routeTo("ask_group"), extractorModel: adminFacts({ action: "recruit", toMatchTime: true }) };
    const r = await ask("gruba sor, oynayabilecek var mı", "ask_group", { deps });
    expect(r?.outcome).toBe("group-asked");
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
  });

  it("ask_group, tagged, a partnered club, the extractor failing: the players' group ask as before", async () => {
    partnerWords.activePartnerChoices.mockResolvedValue([SUTTON]);
    const router = routeTo("ask_group");
    const broken: PipelineModel = { name: "broken", async complete() { throw new Error("529"); } };
    const r = await ask("@Match Time ask in the group if anyone is free", "ask_group", { deps: { routerModel: router, extractorModel: broken } });
    expect(r?.outcome).toBe("group-asked");
  });

  it("admin_ops, recruit from a partner club: the shared door, via hq, one reply", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: recruitFromPartners("Sutton") };
    const r = await ask("ask Sutton if anyone can play tonight", "admin_ops", { deps });
    expect(partnerWords.askPartnersFromWords).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: "org-fnf", requestedByUserId: "u-admin", via: "hq", clubRef: "Sutton", lang: "en", now: NOW }),
    );
    expect(r).toEqual({ route: "admin_ops", outcome: "xask-words-asked", replyText: "I've asked *Sutton FC*'s organisers." });
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
  });

  it("no club named: clubRef null, every partner", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: recruitFromPartners("") };
    await ask("search for players from our partner groups", "admin_ops", { deps });
    expect(partnerWords.askPartnersFromWords.mock.calls[0][0].clubRef).toBeNull();
  });

  it("the money collector who is not an organiser may not ask: the one line naming who can", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: recruitFromPartners("Sutton") };
    const r = await ask("ask Sutton if anyone can play", "admin_ops", {
      deps,
      organiser: false,
      member: true,
      senderUserId: "u-collector",
      org: { ...ORG, paymentHolderId: "u-collector" },
    });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(r?.replyText).toBe("Only Hamzah or Raihan can ask for players.");
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
  });

  it("a recruit of the club's own players is still not done from HQ, unchanged", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "recruit", lookbackMatches: 5, toMatchTime: true }) };
    const r = await ask("message the lads from the last 5 games", "admin_ops", { deps });
    expect(r?.outcome).toBe("hq-not-here");
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
  });
});

describe("cancelling a match from HQ, and putting it back on (2026-10-22)", () => {
  const deps = (facts: Record<string, unknown>) => ({ routerModel: routeTo("admin_ops"), extractorModel: adminFacts(facts) });
  const DONE = "Done: Friday Night Football, Fri 23 Oct at 20:30 is cancelled. I've told the players' group.";
  beforeEach(() => {
    matchCancel.hqCancelOrRestore.mockResolvedValue({ outcome: "hq-match-cancelled", replyText: DONE });
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
  });

  it("an organiser tags MatchTime to cancel: the next match is cancelled and HQ is told", async () => {
    const r = await ask("@Match Time cancel the session", "admin_ops", { deps: deps({ action: "cancel_match", matchDay: "" }) });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-match-cancelled", replyText: DONE });
    expect(matchCancel.hqCancelOrRestore).toHaveBeenCalledWith({ orgId: "org-fnf", lang: "en", mode: "cancel", dayPhrase: null, pastGame: false, addressed: true, now: NOW });
  });

  // No games until a declared date (2026-12-05): the same door, the range carried.
  it("every game up to a date: the range reaches the same door", async () => {
    await ask("@Match Time cancel all games until 11 January", "admin_ops", { deps: deps({ action: "cancel_match", matchDay: "", everyGame: true, untilDate: "2027-01-11" }) });
    expect(matchCancel.hqCancelOrRestore).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "cancel", range: { everyGame: true, untilDate: "2027-01-11", backFrom: null } }),
    );
  });

  it("untagged (Kemal: it only acts when an admin tags it): nothing written, nothing said", async () => {
    for (const [text, action] of [["Cancel the session", "cancel_match"], ["storm, no game Friday", "cancel_match"], ["it's back on", "restore_match"]]) {
      expect(await ask(text, "admin_ops", { deps: deps({ action }), botMentioned: false })).toBeNull();
    }
    // Not even read (2026-10-31): no router, no extractor.
    expect(requests).toHaveLength(0);
    expect(matchCancel.hqCancelOrRestore).not.toHaveBeenCalled();
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
  });

  it("in Turkish, with the day named", async () => {
    await ask("@Match Time cuma maçı iptal et", "admin_ops", { org: { ...ORG, language: "tr" }, deps: deps({ action: "cancel_match", matchDay: "cuma" }) });
    expect(matchCancel.hqCancelOrRestore).toHaveBeenCalledWith(expect.objectContaining({ lang: "tr", mode: "cancel", dayPhrase: "cuma", addressed: true }));
  });

  it("a game that did not happen (2026-10-28): the extractor's pastGame reaches the one core", async () => {
    await ask("@Match Time Tuesday's game didn't happen", "admin_ops", { deps: deps({ action: "cancel_match", matchDay: "Tuesday", pastGame: true }) });
    expect(matchCancel.hqCancelOrRestore).toHaveBeenCalledWith(expect.objectContaining({ mode: "cancel", dayPhrase: "Tuesday", pastGame: true, addressed: true }));
  });

  it("'it's back on': the cancelled match is put back on", async () => {
    await ask("@Match Time it's back on, uncancel Friday", "admin_ops", { deps: deps({ action: "restore_match", matchDay: "Friday" }) });
    expect(matchCancel.hqCancelOrRestore).toHaveBeenCalledWith(expect.objectContaining({ mode: "restore", dayPhrase: "Friday" }));
  });

  it("a member who is not an organiser: nothing is cancelled, and the model is not asked", async () => {
    const r = await ask("@Match Time cancel the session", "admin_ops", { organiser: false, member: true, senderUserId: "u-player", deps: deps({ action: "cancel_match" }) });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(matchCancel.hqCancelOrRestore).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
  });

  it("the money collector who is not an admin: may give a free place, may not cancel", async () => {
    const r = await ask("@Match Time cancel the session", "admin_ops", {
      org: { ...ORG, paymentHolderId: "u-col" },
      organiser: false,
      member: true,
      senderUserId: "u-col",
      deps: deps({ action: "cancel_match" }),
    });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(r?.replyText).toBe("Only Hamzah or Raihan can cancel the game.");
    expect(matchCancel.hqCancelOrRestore).not.toHaveBeenCalled();
  });

  it("a monthly club: cancelled through the same core as a weekly one (Kemal: every admin feature by tagging)", async () => {
    await ask("@Match Time cancel the session", "admin_ops", { org: { ...ORG, squadMode: "monthly" }, deps: deps({ action: "cancel_match" }) });
    expect(matchCancel.hqCancelOrRestore).toHaveBeenCalledWith(expect.objectContaining({ mode: "cancel" }));
  });

  it("a monthly club: put back on through the same core", async () => {
    await ask("@Match Time it's back on", "admin_ops", { org: { ...ORG, squadMode: "monthly" }, deps: deps({ action: "restore_match" }) });
    expect(matchCancel.hqCancelOrRestore).toHaveBeenCalledWith(expect.objectContaining({ mode: "restore" }));
  });

  it("put back on with nothing cancelled, when the owner says nothing: silent", async () => {
    matchCancel.hqCancelOrRestore.mockResolvedValue(null);
    expect(await ask("@Match Time game's on lads", "admin_ops", { deps: deps({ action: "restore_match" }) })).toBeNull();
  });
});

describe("'I can't do that from this group' is one line, and not repeated (2026-10-22)", () => {
  const other = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "other" }) };
  const notHereRow = (at: Date): HqLogRow => ({ waMessageId: `mt:said:not-here:${at.getTime()}:x`, fromMatchTime: true, senderUserId: null, text: "I can't do that from this group.", askRef: null, createdAt: at });
  beforeEach(() => dbMock.adminTeamProposal.findFirst.mockResolvedValue(null));

  it("the first time: the short line, with no help advert, and it is recorded", async () => {
    hqLog.hqLogSince.mockResolvedValue([]);
    const r = await ask("@Match Time change the kit colour", "admin_ops", { deps: other });
    expect(r?.replyText).toBe("I can't do that from this group.");
    expect(hqLog.recordMatchTimeLine).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", idPrefix: "mt:said:not-here:" }));
  });

  it("said an hour ago: silent, and nothing recorded", async () => {
    hqLog.hqLogSince.mockResolvedValue([notHereRow(new Date(NOW.getTime() - 60 * 60 * 1000))]);
    const r = await ask("@Match Time change the kit colour", "admin_ops", { deps: other });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-not-here", replyText: null });
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
  });

  it("said seven hours ago: said again", async () => {
    hqLog.hqLogSince.mockResolvedValue([notHereRow(new Date(NOW.getTime() - 7 * 60 * 60 * 1000))]);
    expect((await ask("@Match Time change the kit colour", "admin_ops", { deps: other }))?.replyText).toBe("I can't do that from this group.");
  });
});

// AN ACTION THAT LEAVES HQ NEEDS TO BE ASKED OF MATCHTIME (2026-10-22).
// FNF HQ 07:22 UTC: Raihan wrote "@89485761081551 can we ask Sutton
// group?". The tag was Kemal, a person. The router sent it to ask_group and
// MatchTime posted "We need 3 more players" in the players' group. Since
// 2026-10-31 (Kemal: "real tag pls") only the real tag of MatchTime opens HQ
// at all; the admin extractor's `toMatchTime` no longer decides anything.
describe("an action that leaves HQ happens only when MatchTime is tagged (2026-10-22, 2026-10-31)", () => {
  const INCIDENT = "@89485761081551 can we ask Sutton group?";
  const SUTTON = { partnershipId: "p1", partnerOrgId: "sutton", name: "Sutton FC" };
  const facts = (f: Record<string, unknown>) => adminFacts({ undo: false, matchDay: "", playersFrom: "club", clubRef: "", ...f });

  it.each(["ask_group", "admin_ops"])("the incident (%s), a person tagged and not MatchTime: nothing posted, nothing read, silent", async (route) => {
    partnerWords.activePartnerChoices.mockResolvedValue([SUTTON]);
    const deps = { routerModel: routeTo(route), extractorModel: facts({ action: "recruit", playersFrom: "partners", clubRef: "Sutton", toMatchTime: true }) };
    expect(await ask(INCIDENT, route, { deps, botMentioned: false })).toBeNull();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it("untagged, though the extractor would say it is spoken to MatchTime: silent (the model never opens HQ)", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: facts({ action: "recruit", toMatchTime: true }) };
    expect(await ask("ask the group if anyone can play", "ask_group", { deps, botMentioned: false })).toBeNull();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
  });

  it("tagged, a club with no partner: asked whatever the extractor says of the addressee (the tag says it)", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: facts({ action: "recruit", toMatchTime: false }) };
    const r = await ask("@Match Time ask the group if anyone can play", "ask_group", { deps });
    expect(r?.outcome).toBe("group-asked");
    expect(requests.map((q) => q.label)).toEqual(["router", "extractor:admin"]);
  });

  it("tagged, a partnered club: the tag wins over the extractor's toMatchTime", async () => {
    partnerWords.activePartnerChoices.mockResolvedValue([SUTTON]);
    const deps = { routerModel: routeTo("ask_group"), extractorModel: facts({ action: "recruit", playersFrom: "partners", clubRef: "Sutton", toMatchTime: false }) };
    const r = await ask("@Match Time ask Sutton if anyone can play", "ask_group", { deps });
    expect(r?.outcome).toBe("xask-words-asked");
  });

  it.each(["recruit", "stats_blast"])("admin_ops %s, untagged: silent, not even the one line", async (action) => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: facts({ action, toMatchTime: false }) };
    expect(await ask("should we send everyone their stats?", "admin_ops", { deps, botMentioned: false })).toBeNull();
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
  });

  it("an untagged free place is silent too; tagged, it is asked about", async () => {
    feeWaiver.proposeFeeFreeInHq.mockResolvedValue({ outcome: "fee-asked", replyText: "Bilal plays free on Fri? YES to confirm." });
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: facts({ action: "fee_waiver", coveredRefs: ["Bilal"], toMatchTime: false }) };
    expect(await ask("Bilal washed the bibs, he's free this week", "admin_ops", { deps, botMentioned: false })).toBeNull();
    expect(feeWaiver.proposeFeeFreeInHq).not.toHaveBeenCalled();
    expect((await ask("@Match Time Bilal washed the bibs, he's free this week", "admin_ops", { deps }))?.outcome).toBe("fee-asked");
  });
});

describe("local player pool L10: asking the pool in HQ, in words and by YES to its notice", () => {
  const fromPool = (f: Record<string, unknown> = {}) =>
    adminFacts({ action: "recruit", undo: false, matchDay: "", playersFrom: "pool", clubRef: "", toMatchTime: true, ...f });
  const POOL_NOTICE = "📋 Fri 16 Oct, 20:00: 6 of 7.\n\n🔎 Or I can ask nearby players from the MatchTime pool (a few near you): say *@Match Time YES* here, or open the match page: https://matchtime.ai/matches/m1";
  const poolWaiting = { ref: "pool-ask:m1", kind: "pool-ask" as const, day: "Fri 16 Oct", askedAt: ASKED };
  const ENV = { MT_POOL_OPEN: "1" };

  it("ask_group, tagged, the extractor reads the pool: the pool is asked in words for the next match, nothing posted", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: fromPool() };
    const r = await ask("@Match Time ask the pool for a player", "ask_group", { deps, poolEnv: ENV });
    // The ask's own message id: a refusal the club can fix is remembered against it (2026-10-28).
    expect(hqPool.askPoolFromWords).toHaveBeenCalledWith({ orgId: "org-fnf", userId: "u-admin", via: "words", lang: "en", now: NOW, env: ENV, remember: { askMessageId: "wa-9" } });
    expect(r).toEqual({ route: "ask_group", outcome: "hq-pool-asked", replyText: expect.stringMatching(/^🔎 Asking nearby players/) });
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
  });

  it("Turkish, tagged: the same ask", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: fromPool() };
    expect((await ask("@Match Time havuzdan bir oyuncu bulur musun", "ask_group", { deps, org: { ...ORG, language: "tr" } }))?.outcome).toBe("hq-pool-asked");
    expect(hqPool.askPoolFromWords).toHaveBeenCalledWith(expect.objectContaining({ via: "words", lang: "tr" }));
  });

  it("the pool wins over partner clubs when the pool is what was asked for", async () => {
    partnerWords.activePartnerChoices.mockResolvedValue([{ partnershipId: "p1", partnerOrgId: "sutton", name: "Sutton FC" }]);
    const deps = { routerModel: routeTo("ask_group"), extractorModel: fromPool() };
    expect((await ask("@Match Time find someone nearby", "ask_group", { deps }))?.outcome).toBe("hq-pool-asked");
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
  });

  it("admin_ops, recruit from the pool: the same door", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: fromPool() };
    expect((await ask("@Match Time get us a player from the app", "admin_ops", { deps }))?.outcome).toBe("hq-pool-asked");
    expect(hqPool.askPoolFromWords).toHaveBeenCalledWith(expect.objectContaining({ via: "words", userId: "u-admin" }));
  });

  it("untagged ('shall we try the pool?'): nothing leaves HQ, silent", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: fromPool({ toMatchTime: false }) };
    expect(await ask("shall we try the pool?", "ask_group", { deps, botMentioned: false })).toBeNull();
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
  });

  it("someone who is not an organiser: the one line naming who can, the pool never asked", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: fromPool() };
    const r = await ask("@Match Time ask the pool for a player", "ask_group", { deps, organiser: false, member: true, senderUserId: "u-pete" });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(r?.replyText).toBe("Only Hamzah or Raihan can ask for players.");
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
    const viaOps = await ask("@Match Time ask the pool for a player", "admin_ops", { deps: { routerModel: routeTo("admin_ops"), extractorModel: fromPool() }, organiser: false, member: true, senderUserId: "u-pete" });
    expect(viaOps?.outcome).toBe("hq-only-organisers");
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
  });

  it("a monthly club: not from HQ (the one line)", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: fromPool() };
    expect((await ask("@Match Time ask the pool", "admin_ops", { deps, org: { ...ORG, squadMode: "monthly" } }))?.outcome).toBe("hq-not-here");
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
  });

  it("ask_group of the club's own group is still the players' group ask (the extractor now always says which)", async () => {
    const deps = { routerModel: routeTo("ask_group"), extractorModel: adminFacts({ action: "recruit", playersFrom: "club", toMatchTime: true }) };
    expect((await ask("@Match Time ask the group if anyone can play", "ask_group", { deps }))?.outcome).toBe("group-asked");
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
  });

  it("the router is shown the pool notice as waiting for a YES", async () => {
    hqPool.poolNoticesAwaiting.mockResolvedValue([poolWaiting]);
    await ask("who has the bibs?", "none", { poolEnv: ENV });
    expect(hqPool.poolNoticesAwaiting).toHaveBeenCalledWith("org-fnf", NOW, "en", ENV);
    expect(requests[0].user).toContain("WAITING: YES to ask nearby players from the MatchTime player pool for Fri 16 Oct");
  });

  it("YES right after the notice: the pool is asked for that notice's match, via notice", async () => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqPool.poolNoticesAwaiting.mockResolvedValue([poolWaiting]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "pool-ask:m1", POOL_NOTICE)]);
    const r = await ask("yes", "approve", { poolEnv: ENV });
    expect(hqPool.askPoolFromWords).toHaveBeenCalledWith({ orgId: "org-fnf", matchId: "m1", userId: "u-admin", via: "notice", lang: "en", now: NOW, env: ENV });
    expect(r?.outcome).toBe("hq-pool-asked");
  });

  it("YES quoting the notice, later: the same", async () => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqPool.poolNoticesAwaiting.mockResolvedValue([poolWaiting]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "pool-ask:m1", POOL_NOTICE), orgRow(new Date(ASKED.getTime() + 60_000))]);
    const r = await ask("go on then", "approve", { quoted: { text: POOL_NOTICE, fromMatchTime: true } });
    expect(r?.outcome).toBe("hq-pool-asked");
  });

  it("YES after other talk: MatchTime asks once whether it is about the pool, logged as that question", async () => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqPool.poolNoticesAwaiting.mockResolvedValue([poolWaiting]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "pool-ask:m1", POOL_NOTICE), orgRow(new Date(ASKED.getTime() + 60_000))]);
    const r = await ask("yes", "approve");
    expect(r).toEqual({ route: "approve", outcome: "hq-confirm-asked", replyText: "Is that YES to asking nearby players from the MatchTime player pool for Fri 16 Oct?" });
    expect(hqLog.recordMatchTimeQuestion).toHaveBeenCalledWith(expect.objectContaining({ askRef: "pool-ask:m1", confirm: true }));
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
  });

  it("the pool notice and the teams both waiting, after talk: asks which, asks nothing of the pool", async () => {
    hqPool.poolNoticesAwaiting.mockResolvedValue([poolWaiting]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1"), mtRow(ASKED, "pool-ask:m1", POOL_NOTICE), orgRow(new Date(ASKED.getTime() + 60_000))]);
    const r = await ask("yes", "approve");
    expect(r?.outcome).toBe("hq-confirm-asked");
    expect(hqLog.recordMatchTimeQuestion).toHaveBeenCalledWith(expect.objectContaining({ askRef: "which" }));
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
  });

  it("a YES to the pool notice from someone who is not an organiser: the one line, nothing asked", async () => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqPool.poolNoticesAwaiting.mockResolvedValue([poolWaiting]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "pool-ask:m1", POOL_NOTICE)]);
    const r = await ask("yes", "approve", { organiser: false, member: true, senderUserId: "u-pete" });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
  });

  it("the pool's waiting items never fail HQ: a read error is nothing waiting", async () => {
    hqPool.poolNoticesAwaiting.mockRejectedValue(new Error("down"));
    expect((await ask("looks good, go", "approve"))?.outcome).toBe("teams-final");
  });
});

describe("L10 follow-up: YES to a guest who wants to join (L8's notice)", () => {
  const NOTICE = "🙋 Sam K played with you on Tue 27 Oct as a guest and wants to join your group. Say *@Match Time YES* here to send them the group's invite link, or tap Send the invite link on their card: https://matchtime.ai/admin/guests?tab=history";
  const join = { ref: "join-request:inv1", kind: "join-request" as const, day: null, names: "Sam K", askedAt: ASKED };
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqPool.joinRequestsAwaiting.mockResolvedValue([join]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "join-request:inv1", NOTICE)]);
  });

  it("the router is shown it as waiting", async () => {
    await ask("who has the bibs?", "none");
    expect(hqPool.joinRequestsAwaiting).toHaveBeenCalledWith("org-fnf", NOW);
    expect(requests[0].user).toContain("WAITING: YES to send Sam K, a guest who played here and wants to join, the players' group's invite link");
  });

  it("YES right after the notice: the card's own Send the invite link, by the organiser", async () => {
    const env = { MT_POOL_OPEN: "1" };
    const r = await ask("yes", "approve", { poolEnv: env });
    expect(hqPool.answerJoinRequestInHq).toHaveBeenCalledWith({ orgId: "org-fnf", invitationId: "inv1", actorId: "u-admin", lang: "en", now: NOW, env });
    expect(r).toEqual({ route: "approve", outcome: "hq-join-link-sent", replyText: "✅ Sending Sam K the players' group's invite link." });
  });

  it("answered on the card meanwhile: nothing waiting", async () => {
    hqPool.answerJoinRequestInHq.mockResolvedValue(null);
    expect((await ask("yes", "approve"))?.outcome).toBe("hq-nothing-waiting");
  });

  it("a player's YES: the one line, nothing sent", async () => {
    expect((await ask("yes", "approve", { organiser: false, member: true, senderUserId: "u-pete" }))?.outcome).toBe("hq-only-organisers");
    expect(hqPool.answerJoinRequestInHq).not.toHaveBeenCalled();
  });

  it("with the pool notice waiting too, after talk: asks which, naming both", async () => {
    hqPool.poolNoticesAwaiting.mockResolvedValue([{ ref: "pool-ask:m1", kind: "pool-ask", day: "Fri 16 Oct, 20:00", askedAt: ASKED }]);
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "pool-ask:m1"), mtRow(ASKED, "join-request:inv1", NOTICE), orgRow(new Date(ASKED.getTime() + 60_000))]);
    const r = await ask("yes", "approve");
    expect(r?.replyText).toBe(
      "Which one is that YES for: asking nearby players from the MatchTime player pool for Fri 16 Oct, 20:00, or sending Sam K the players' group's invite link? Reply to that message with *@Match Time YES*.",
    );
    expect(hqPool.answerJoinRequestInHq).not.toHaveBeenCalled();
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
  });

  it("never fails HQ: a read error is nothing waiting", async () => {
    hqPool.joinRequestsAwaiting.mockRejectedValue(new Error("down"));
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "teams:m1")]);
    dbMock.adminTeamProposal.findFirst.mockResolvedValue({ matchId: "m1", askedAt: ASKED, state: "proposed" });
    expect((await ask("looks good, go", "approve"))?.outcome).toBe("teams-final");
  });
});

// 2026-10-31 (Kemal): quiet hours by tagging MatchTime in HQ, through the
// one core the settings page uses (quiet-hours-words.ts -> quiet-hours-save.ts).
describe("quiet hours from HQ", () => {
  const deps = (facts: Record<string, unknown>) => ({ routerModel: routeTo("admin_ops"), extractorModel: adminFacts(facts) });
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
    quietWords.applyQuietHoursWords.mockReset();
    quietWords.applyQuietHoursWords.mockResolvedValue({ outcome: "quiet-hours-off", replyText: "✅ Quiet hours are off. I'll post at any time of day." });
  });

  it("an organiser's tagged \"turn off quiet hours\": switched off, and the reply says so", async () => {
    const r = await ask("@Match Time turn off quiet hours now", "admin_ops", { deps: deps({ action: "quiet_hours", quietOff: true, toMatchTime: true }) });
    expect(quietWords.applyQuietHoursWords).toHaveBeenCalledWith({ orgId: "org-fnf", off: true, from: null, to: null, lang: "en", now: NOW });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-quiet-hours-off", replyText: "✅ Quiet hours are off. I'll post at any time of day." });
  });

  it("the times read are passed on", async () => {
    await ask("@Match Time quiet from 22:00 to 8am", "admin_ops", { deps: deps({ action: "quiet_hours", quietFrom: "22:00", quietTo: "08:00", toMatchTime: true }) });
    expect(quietWords.applyQuietHoursWords).toHaveBeenCalledWith(expect.objectContaining({ off: false, from: "22:00", to: "08:00" }));
  });

  it("a member of HQ who is not an organiser: the one line naming who can, nothing changed", async () => {
    const r = await ask("@Match Time turn off quiet hours now", "admin_ops", { deps: deps({ action: "quiet_hours", quietOff: true, toMatchTime: true }), organiser: false, senderUserId: "u-2" });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(quietWords.applyQuietHoursWords).not.toHaveBeenCalled();
  });
});

// 2026-11-03 (the Vets play 6, 7 or 8 a side): a game's fewest and most
// players, and one game switched to another size, by tagging MatchTime in
// HQ, through the activities page's and the switch page's own cores.
describe("a game's sizes from HQ", () => {
  const deps = (facts: Record<string, unknown>) => ({ routerModel: routeTo("admin_ops"), extractorModel: adminFacts(facts) });
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
    rangeWords.applyPlayerRangeWords.mockReset();
    rangeWords.applyPlayerRangeWords.mockResolvedValue({ outcome: "player-range-set", replyText: "✅ Done. *Vets 7s* is played with 12 to 16 players now." });
    switchWords.applySwitchFormatWords.mockReset();
    switchWords.applySwitchFormatWords.mockResolvedValue({ outcome: "format-switched", replyText: "✅ Done: Monday is 8-a-side now, 16 places." });
  });

  it("an organiser's tagged \"we play 12 to 16\": set, and the reply says so", async () => {
    const r = await ask("@Match Time we play 12 to 16", "admin_ops", { deps: deps({ action: "player_numbers", minPlayers: 12, maxPlayers: 16, toMatchTime: true }) });
    expect(rangeWords.applyPlayerRangeWords).toHaveBeenCalledWith({ orgId: "org-fnf", minPlayers: 12, maxPlayers: 16, fullTeams: false, matchDay: null, lang: "en" });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-player-range-set", replyText: "✅ Done. *Vets 7s* is played with 12 to 16 players now." });
  });

  it("back to full teams, and a day, are passed on", async () => {
    await ask("@Match Time back to full teams on Monday", "admin_ops", { deps: deps({ action: "player_numbers", fullTeams: true, matchDay: "on Monday", toMatchTime: true }) });
    expect(rangeWords.applyPlayerRangeWords).toHaveBeenCalledWith(expect.objectContaining({ minPlayers: null, fullTeams: true, matchDay: "on Monday" }));
  });

  it("an organiser's tagged \"make it 8 aside\": switched through the one core", async () => {
    const r = await ask("@Match Time make it 8 aside", "admin_ops", { deps: deps({ action: "switch_format", size: 8, aSide: true, toMatchTime: true }) });
    expect(switchWords.applySwitchFormatWords).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", perSide: 8, matchDay: null, via: "hq", lang: "en", explicit: true }));
    expect(r?.outcome).toBe("hq-format-switched");
  });

  it("a member of HQ who is not an organiser: the one line naming who can, nothing changed", async () => {
    const r = await ask("@Match Time we play 12 to 16", "admin_ops", { deps: deps({ action: "player_numbers", minPlayers: 12, toMatchTime: true }), organiser: false, senderUserId: "u-2" });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(rangeWords.applyPlayerRangeWords).not.toHaveBeenCalled();
    const s = await ask("@Match Time make it 8 aside", "admin_ops", { deps: deps({ action: "switch_format", size: 8, aSide: true, toMatchTime: true }), organiser: false, senderUserId: "u-2" });
    expect(s?.outcome).toBe("hq-only-organisers");
    expect(switchWords.applySwitchFormatWords).not.toHaveBeenCalled();
  });
});

// 2026-11-23 (Sutton FC, players' group, the same pipeline here): "@Match
// Time switch to 5aside, then invite local player pool for the remaining
// slots" did the switch alone. The admin extractor now lists every action,
// in order; HQ does each through its own case, in that order, and says ONE
// reply, naming any action that did nothing in the sender's words.
describe("several admin actions in one HQ message", () => {
  const deps = (facts: Record<string, unknown>) => ({ routerModel: routeTo("admin_ops"), extractorModel: adminFacts(facts) });
  const SWITCH_5 = { action: "switch_format", words: "switch to 5aside", size: 5, aSide: true };
  const POOL = { action: "recruit", words: "invite local player pool for the remaining slots", playersFrom: ["pool"], clubRef: "" };
  const BODY = "@Match Time switch to 5aside, then invite local player pool for the remaining slots";
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
    partnerWords.activePartnerChoices.mockResolvedValue([]);
    switchWords.applySwitchFormatWords.mockReset();
    switchWords.applySwitchFormatWords.mockResolvedValue({ outcome: "format-switched", replyText: "✅ Done: Tuesday is 5-a-side now, 10 places." });
    hqPool.askPoolFromWords.mockClear();
  });

  it("the Sutton message: switched, THEN the pool asked, one reply with both lines in order", async () => {
    const order: string[] = [];
    switchWords.applySwitchFormatWords.mockImplementation(async () => (order.push("switch"), { outcome: "format-switched", replyText: "✅ Done: Tuesday is 5-a-side now, 10 places." }));
    hqPool.askPoolFromWords.mockImplementationOnce(async () => (order.push("pool"), { outcome: "hq-pool-asked", replyText: "🔎 Asking nearby players for 3 places." }));
    const r = await ask(BODY, "admin_ops", { deps: deps({ toMatchTime: true, actions: [SWITCH_5, POOL] }) });
    expect(order).toEqual(["switch", "pool"]);
    expect(switchWords.applySwitchFormatWords).toHaveBeenCalledWith(expect.objectContaining({ perSide: 5, via: "hq" }));
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-format-switched+hq-pool-asked", replyText: "✅ Done: Tuesday is 5-a-side now, 10 places.\n\n🔎 Asking nearby players for 3 places." });
  });

  it("an action MatchTime has no action for is named in the one reply, in the sender's words", async () => {
    const r = await ask("@Match Time switch to 5aside and order new bibs", "admin_ops", {
      deps: deps({ toMatchTime: true, actions: [SWITCH_5, { action: "other", words: "order new bibs" }] }),
    });
    expect(r?.replyText).toBe("✅ Done: Tuesday is 5-a-side now, 10 places.\n\nI couldn't do this part of your message: \"order new bibs\". Please ask me for it on its own.");
  });

  it("the switch did not go through (how many a side?): the pool is NOT asked, and is named", async () => {
    switchWords.applySwitchFormatWords.mockResolvedValue({ outcome: "format-no-size", replyText: "How many a side?" });
    const r = await ask(BODY, "admin_ops", { deps: deps({ toMatchTime: true, actions: [SWITCH_5, POOL] }) });
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
    expect(r?.replyText).toBe(
      "How many a side?\n\nI couldn't do this part of your message: \"invite local player pool for the remaining slots\". Please ask me for it on its own.",
    );
  });

  // Review of #629, item 1: the same message routed ask_group in HQ.
  it("routed ask_group: the whole list is carried out (switch, then the pool), never the first alone", async () => {
    const order: string[] = [];
    switchWords.applySwitchFormatWords.mockImplementation(async () => (order.push("switch"), { outcome: "format-switched", replyText: "✅ Done: Tuesday is 5-a-side now, 10 places." }));
    hqPool.askPoolFromWords.mockImplementationOnce(async () => (order.push("pool"), { outcome: "hq-pool-asked", replyText: "🔎 Asking nearby players for 3 places." }));
    const r = await ask(BODY, "ask_group", { deps: { routerModel: routeTo("ask_group"), extractorModel: adminFacts({ toMatchTime: true, actions: [SWITCH_5, POOL] }) } });
    expect(order).toEqual(["switch", "pool"]);
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(r?.replyText).toBe("✅ Done: Tuesday is 5-a-side now, 10 places.\n\n🔎 Asking nearby players for 3 places.");
  });

  // Review of #629, item 1: a reader before the route (a tagged follow-up to
  // the organisers' ask) reads several actions: all of them are done.
  it("a follow-up read before the route with several actions: every action, in order", async () => {
    const STORED: StoredAsk = { facts: { kind: "admin", action: "recruit", pool: true, toMatchTime: true }, at: new Date(NOW.getTime() - 60_000) };
    quietWords.applyQuietHoursWords.mockResolvedValue({ outcome: "quiet-hours-off", replyText: "🌙 Quiet hours are off." });
    const setVenueFromWords = vi.fn(async () => ({ outcome: "venue-set" as const, replyText: "📍 Done, your pitch is *Goals Sutton*.", set: true }));
    const r = await ask("@Match Time our pitch is Goals Sutton, and turn off quiet hours", "none", {
      deps: {
        routerModel: routeTo("none"),
        extractorModel: adminFacts({ toMatchTime: true, actions: [{ action: "set_venue", venueName: "Goals Sutton", words: "our pitch is Goals Sutton" }, { action: "quiet_hours", quietOff: true, words: "turn off quiet hours" }] }),
        latestAskForRetry: vi.fn(async (): Promise<StoredAsk | null> => STORED),
        setVenueFromWords,
      },
    });
    expect(setVenueFromWords).toHaveBeenCalled();
    expect(quietWords.applyQuietHoursWords).toHaveBeenCalled();
    expect(r?.replyText).toBe("📍 Done, your pitch is *Goals Sutton*.\n\n🌙 Quiet hours are off.");
  });

  it("a switch, then ask the group: the players' group is asked after the switch", async () => {
    groupAsk.askPlayersGroup.mockResolvedValue({ outcome: "group-asked", replyText: "📣 Asked the group." });
    const r = await ask("@Match Time switch to 5aside, then ask the group", "admin_ops", {
      deps: deps({ toMatchTime: true, actions: [SWITCH_5, { action: "recruit", playersFrom: ["club"], clubRef: "", words: "ask the group" }] }),
    });
    expect(groupAsk.askPlayersGroup).toHaveBeenCalled();
    expect(r?.replyText).toBe("✅ Done: Tuesday is 5-a-side now, 10 places.\n\n📣 Asked the group.");
  });

  // Review of #629, item 6.
  it("the pool after a switch of another game: asked for the game the switch changed", async () => {
    switchWords.applySwitchFormatWords.mockResolvedValue({ outcome: "format-switched", replyText: "✅ Done: Thursday is 5-a-side now, 10 places.", matchId: "m-thu" });
    await ask(BODY, "admin_ops", { deps: deps({ toMatchTime: true, actions: [{ ...SWITCH_5, matchDay: "Thursday" }, POOL] }) });
    expect(hqPool.askPoolFromWords).toHaveBeenCalledWith(expect.objectContaining({ matchId: "m-thu" }));
  });

  it("someone who is not an organiser: each action's own refusal, nothing done", async () => {
    const r = await ask(BODY, "admin_ops", { deps: deps({ toMatchTime: true, actions: [SWITCH_5, POOL] }), organiser: false, senderUserId: "u-2" });
    expect(switchWords.applySwitchFormatWords).not.toHaveBeenCalled();
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
    expect(r?.outcome).toMatch(/hq-only-organisers/);
  });
});

// 2026-11-09 (Vets MNF): "@Match Time DM these people" in HQ, quoting a
// message (a forwarded one too) or the one above: the players' group's own
// door (`named-invite.ts`), an organiser's alone, never a place asked.
describe("DM the people tagged, from HQ", () => {
  const named = { action: "recruit", playersFrom: ["named"], clubRef: "", toMatchTime: true };
  const dm = (invited: number, outcome = "named-done") =>
    vi.fn(async () => ({ outcome, replyText: invited ? "✅ Done. I've sent the invite to Ali." : "I couldn't see anyone tagged in that message, so I haven't messaged anyone.", invited, from: null, matchId: null }));
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
    partnerWords.activePartnerChoices.mockResolvedValue([]);
  });

  it.each(["admin_ops", "ask_group"])("routed %s: the people tagged in the quoted message are DM'd, nobody else asked", async (route) => {
    const dmNamedPeople = dm(1);
    const r = await ask("@Match Time DM them", route, {
      deps: { routerModel: routeTo(route), extractorModel: adminFacts(named), dmNamedPeople },
      chatId: "hq@g.us",
      mentionNames: [],
      quoted: { messageId: "3EB0QUOTED", text: "@Ali @Sam fancy it?", fromMatchTime: false },
    });
    expect(dmNamedPeople).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: "org-fnf", chatId: "hq@g.us", requesterUserId: "u-admin", message: expect.objectContaining({ waMessageId: "wa-9", quotedMessageId: "3EB0QUOTED" }) }),
    );
    expect(r).toEqual({ route, outcome: "hq-named-done", replyText: "✅ Done. I've sent the invite to Ali." });
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
  });

  it.each(["admin_ops", "ask_group"])("a monthly club, routed %s: the same as a weekly one, as in the players' group (review #8)", async (route) => {
    const dmNamedPeople = dm(1);
    const r = await ask("@Match Time DM them", route, {
      org: { ...ORG, squadMode: "monthly" },
      deps: { routerModel: routeTo(route), extractorModel: adminFacts(named), dmNamedPeople },
      quoted: { messageId: "3EB0QUOTED", text: "@Ali fancy it?", fromMatchTime: false },
    });
    expect(dmNamedPeople).toHaveBeenCalledTimes(1);
    expect(r?.outcome).toBe("hq-named-done");
  });

  it("a monthly club's other ask_group requests are still not done from here", async () => {
    const dmNamedPeople = dm(1);
    const r = await ask("@Match Time ask the group", "ask_group", {
      org: { ...ORG, squadMode: "monthly" },
      deps: { routerModel: routeTo("ask_group"), extractorModel: adminFacts({ action: "recruit", playersFrom: ["club"], clubRef: "", toMatchTime: true }), dmNamedPeople },
    });
    expect(dmNamedPeople).not.toHaveBeenCalled();
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(r?.outcome).toBe("hq-not-here");
  });

  it("the invite door failing: a short reply, never silence (review #10)", async () => {
    const r = await ask("@Match Time DM them", "admin_ops", {
      deps: { routerModel: routeTo("admin_ops"), extractorModel: adminFacts(named), dmNamedPeople: vi.fn(async () => { throw new Error("boom"); }) },
      quoted: { messageId: "3EB0QUOTED", text: "@Ali fancy it?", fromMatchTime: false },
    });
    expect(r?.outcome).toBe("hq-named-failed");
    expect(r?.replyText).toBe("Something went wrong, so I haven't messaged anyone. Please try again in a minute.");
  });

  it("nobody DM'd: an outcome that carries no tick", async () => {
    const r = await ask("@Match Time DM the people above", "admin_ops", {
      deps: { routerModel: routeTo("admin_ops"), extractorModel: adminFacts(named), dmNamedPeople: dm(0, "named-nobody-tagged") },
    });
    expect(r?.outcome).toBe("hq-named-nobody-tagged");
  });

  it("a member of HQ who is not an organiser: the one line naming who can, nobody DM'd", async () => {
    const dmNamedPeople = dm(1);
    const r = await ask("@Match Time DM these people", "ask_group", {
      deps: { routerModel: routeTo("ask_group"), extractorModel: adminFacts(named), dmNamedPeople },
      organiser: false,
      senderUserId: "u-2",
    });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(dmNamedPeople).not.toHaveBeenCalled();
  });
});

// 2026-10-28 (Kemal): "try again" after a refusal, and "set the pitch", in
// HQ, by an organiser asking MatchTime. Through the same doors as the
// players' group: the stored ask (refused-ask-retry.ts), the venue lookup
// (venue-from-words.ts). Nothing parsed from the words by code.
describe("try again, and set the pitch, from HQ", () => {
  const STORED: StoredAsk = { facts: { kind: "admin", action: "recruit", partnerClubs: true, pool: true, toMatchTime: true }, at: new Date(NOW.getTime() - 120_000) };
  const hqDeps = (facts: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    routerModel: routeTo("admin_ops"),
    extractorModel: adminFacts(facts),
    latestAskForRetry: vi.fn(async (): Promise<StoredAsk | null> => STORED),
    setVenueFromWords: vi.fn(async () => ({ outcome: "venue-set" as const, replyText: "📍 Done, your pitch is *Goals Sutton*.", set: true })),
    ...over,
  });
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
    partnerWords.activePartnerChoices.mockResolvedValue([{ partnershipId: "p1", partnerOrgId: "o2", name: "Sutton" }]);
    partnerWords.askPartnersFromWords.mockResolvedValue({ outcome: "xask-words-asked", replyText: "Asked Sutton.", asked: 1 });
    hqPool.askPoolFromWords.mockResolvedValue({ outcome: "hq-pool-asked", replyText: "Asked the pool." });
  });

  it("an organiser's tagged try again: the stored ask is made again, partners then the pool", async () => {
    const deps = hqDeps({ action: "retry_ask", toMatchTime: true });
    const r = await ask("@Match Time added the venue location", "admin_ops", { deps });
    expect(deps.latestAskForRetry).toHaveBeenCalledWith({ orgId: "org-fnf", where: "hq", now: NOW });
    expect(partnerWords.askPartnersFromWords).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", via: "hq", clubRef: null }));
    expect(hqPool.askPoolFromWords).toHaveBeenCalled();
    expect(r?.replyText).toContain("Asked Sutton.");
    expect(r?.replyText).toContain("Asked the pool.");
  });

  it("nothing stored to repeat: one short line, nobody asked", async () => {
    const deps = hqDeps({ action: "retry_ask", toMatchTime: true }, { latestAskForRetry: vi.fn(async (): Promise<StoredAsk | null> => null) });
    const r = await ask("@Match Time done, try again", "admin_ops", { deps });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-retry-nothing", replyText: "👍 Thanks. There's nothing of mine waiting to try again." });
    expect(partnerWords.askPartnersFromWords).not.toHaveBeenCalled();
    expect(hqPool.askPoolFromWords).not.toHaveBeenCalled();
  });

  it("an organiser names the pitch: set, and the reply names it", async () => {
    const deps = hqDeps({ action: "set_venue", venueName: "Goals Sutton", toMatchTime: true });
    const r = await ask("@Match Time our pitch is Goals Sutton", "admin_ops", { deps });
    expect(deps.setVenueFromWords).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", userId: "u-admin", words: "Goals Sutton", choice: null, lang: "en" }));
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-venue-set", replyText: "📍 Done, your pitch is *Goals Sutton*." });
  });

  it("a member of HQ who is not an organiser, tagged: the one line naming who can, nothing done", async () => {
    const deps = hqDeps({ action: "set_venue", venueName: "Goals Sutton", toMatchTime: true });
    const r = await ask("@Match Time our pitch is Goals Sutton", "admin_ops", { deps, organiser: false, senderUserId: "u-2" });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(deps.setVenueFromWords).not.toHaveBeenCalled();
  });

  it("routed ask_group (as the router did for the live case): the stored ask, never a post in the players' group", async () => {
    const deps = { ...hqDeps({ action: "retry_ask", toMatchTime: true }), routerModel: routeTo("ask_group") };
    const r = await ask("@Match Time added the venue location", "ask_group", { deps });
    expect(groupAsk.askPlayersGroup).not.toHaveBeenCalled();
    expect(hqPool.askPoolFromWords).toHaveBeenCalled();
    expect(r?.replyText).toContain("Asked the pool.");
  });

  it("a tagged \"2\" right after MatchTime's list of places: that place of the list's own words, whatever the route; untagged, silent (2026-10-31)", async () => {
    hqLog.hqLogSince.mockResolvedValue([
      { waMessageId: "mt:venue-pick:1", fromMatchTime: true, senderUserId: null, text: "I found more than one place for *Goals Sutton*. Which one is it?", askRef: "venue-pick:Goals Sutton", createdAt: new Date(NOW.getTime() - 60_000) },
    ]);
    const deps = { ...hqDeps({ action: "set_venue", venueName: "", venueChoice: 2, toMatchTime: true }), routerModel: routeTo("none") };
    expect(await ask("2", "none", { deps, botMentioned: false })).toBeNull();
    expect(deps.setVenueFromWords).not.toHaveBeenCalled();
    const r = await ask("@Match Time 2", "none", { deps });
    expect(deps.setVenueFromWords).toHaveBeenCalledWith(expect.objectContaining({ words: "Goals Sutton", choice: 2 }));
    expect(r?.outcome).toBe("hq-venue-set");
  });

  it("routed none, tagged, minutes after the organisers' ask: still the stored ask again", async () => {
    const deps = { ...hqDeps({ action: "retry_ask", toMatchTime: true }), routerModel: routeTo("none") };
    const r = await ask("@Match Time added the venue location", "none", { deps });
    expect(hqPool.askPoolFromWords).toHaveBeenCalled();
    expect(r?.replyText).toContain("Asked the pool.");
  });

  it("routed none with no recent ask: no extra read, the organisers' own conversation as before", async () => {
    const deps = { ...hqDeps({ action: "retry_ask", toMatchTime: true }, { latestAskForRetry: vi.fn(async (): Promise<StoredAsk | null> => null) }), routerModel: routeTo("none") };
    const r = await ask("@Match Time added the venue location", "none", { deps });
    expect(r).toBeNull();
    expect(requests.filter((q) => q.label === "extractor:admin")).toHaveLength(0);
  });

  it("untagged: their conversation, nothing done or said", async () => {
    const deps = hqDeps({ action: "retry_ask", toMatchTime: true });
    const r = await ask("try again tomorrow lads", "admin_ops", { deps, botMentioned: false });
    expect(r).toBeNull();
    expect(deps.latestAskForRetry).not.toHaveBeenCalled();
  });
});

// 2026-10-29: a monthly club's organiser pasting the COMING month's list in
// HQ. Read by the monthly reader (a model) here, inside the door, before
// the router; its proposal is the reply.
describe("a monthly club's coming-month list, read inside the door", () => {
  it("an organiser's paste is offered to start the coming month, and its proposal is the reply", async () => {
    const list = { month: { month: 11, year: null }, slots: [], sections: { cantPlay: [], reserves: [], other: [] } };
    monthlyReader.readMonthlyMessage.mockResolvedValueOnce({ kind: "list", list, gameDay: null, listOf: "month", residual: "" });
    monthSeedRead.proposeMonthSeedPaste.mockResolvedValueOnce({ outcome: "month-seed-proposed", replyText: "📋 I read your list for November" });
    const r = await ask("List for November\n1. A\n2. B", "none", { org: { ...ORG, squadMode: "monthly" } });
    // Read ONCE here; the draft is made from that reading.
    expect(monthSeedRead.proposeMonthSeedPaste).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", text: "List for November\n1. A\n2. B", list }));
    expect(r).toEqual({ route: null, outcome: "month-seed-proposed", replyText: "📋 I read your list for November" });
    expect(requests).toEqual([]);
  });

  it("untagged (2026-10-31): never read, silent", async () => {
    monthSeedRead.proposeMonthSeedPaste.mockResolvedValueOnce({ outcome: "month-seed-proposed", replyText: "📋 I read your list for November" });
    expect(await ask("List for November\n1. A\n2. B", "none", { org: { ...ORG, squadMode: "monthly" }, botMentioned: false })).toBeNull();
    expect(monthSeedRead.proposeMonthSeedPaste).not.toHaveBeenCalled();
  });

  it("a weekly club, or a member who is not an organiser, is never offered it", async () => {
    monthSeedRead.proposeMonthSeedPaste.mockClear();
    await ask("List for November\n1. A\n2. B", "none");
    expect(monthSeedRead.proposeMonthSeedPaste).not.toHaveBeenCalled();
  });

  it("'@Match Time add Tom to the November list, he's paid' (2026-11-03): the add is applied here and its answer is the reply, before the router", async () => {
    const add = { kind: "add", month: 11, choice: "in", days: [], games: null, person: { memberId: "u-tom", name: "Tom" }, paid: true, paidPence: null };
    monthlyReader.readMonthlyMessage.mockResolvedValueOnce(add);
    const r = await ask("@Match Time add Tom to the November list, he's paid", "other_att", { org: { ...ORG, squadMode: "monthly" } });
    expect(monthNewcomers.applyMonthAdd).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", reading: add }));
    expect(r).toEqual({ route: null, outcome: "month-add-done", replyText: "✅ Tom is on the November list" });
    expect(requests).toEqual([]);
  });

  it("a weekly club's 'add Tom' is never read for a month", async () => {
    monthlyReader.readMonthlyMessage.mockClear();
    await ask("@Match Time add Tom to the list", "other_att");
    expect(monthlyReader.readMonthlyMessage).not.toHaveBeenCalled();
  });
});

describe("a monthly club's collector answering the paid-claims list, inside the door", () => {
  it("his answer is read here (by the model), and its reply is HQ's", async () => {
    monthPayment.handleCollectorPaidReply.mockResolvedValueOnce({ handled: "month-paid-confirmed", orgId: "org-fnf", replyText: "✅ Confirmed for November: Alex." });
    const r = await ask("1 and 3 are in", "none", { org: { ...ORG, squadMode: "monthly" } });
    expect(monthPayment.handleCollectorPaidReply).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-fnf", text: "1 and 3 are in" }));
    expect(r).toEqual({ route: null, outcome: "month-paid-confirmed", replyText: "✅ Confirmed for November: Alex." });
  });

  it("untagged, even replying to MatchTime's list (2026-10-31, \"real tag pls\"): never read, nothing confirmed", async () => {
    const r = await ask("1 and 3 are in", "none", { org: { ...ORG, squadMode: "monthly" }, quoted: { text: "Paid claims for November: 1. Alex", fromMatchTime: true }, botMentioned: false });
    expect(r).toBeNull();
    expect(monthPayment.handleCollectorPaidReply).not.toHaveBeenCalled();
  });
});

// ── 2026-10-30, Kemal: making or remaking teams needs the tag; the team
//    sheet only when asked of MatchTime; an earlier set of teams back ─────
describe("HQ teams by fact (2026-10-30, FNF HQ)", () => {
  // The HQ squad reader reads a balancer message too (2026-11-10): here it
  // reads the teams, so the teams handling is what is under test.
  beforeEach(() => {
      paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
  });
  const OLD_SHEET = { id: "sheet-tue", matchId: "m1", slots: [{ userId: "u-ali", team: "RED" }], createdAt: new Date("2026-10-27T17:09:00Z") };
  const TUE_SHEET_POST = { messageId: "3EB0TUE", text: TEAMS_TEXT, fromMatchTime: true };

  it("untagged teams words (a build, a pairing, a remark, a swap, the sheet, the poster): nothing read, done or drawn (2026-10-31)", async () => {
    const cases: Array<[string, string]> = [
      ["Make teams", "balancer"],
      ["Stick keeper. Ali and Habib on one team", "balancer"],
      ["Ali and Habib always end up together lol", "balancer"],
      ["Swap Rafi and Yorel", "balancer"],
      ["Make teams and the graphic", "team_sheet"],
      ["can you do the poster for this week", "poster"],
    ];
    for (const [text, route] of cases) {
      expect(await ask(text, route, { botMentioned: false, deps: { routerModel: routeTo(route), extractorModel: teamsFacts({ action: "generate" }) } })).toBeNull();
    }
    expect(await ask("posteri gönder", "poster", { org: { ...ORG, language: "tr" }, botMentioned: false })).toBeNull();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(graphics.answerGraphicRequest).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it("a reply to MatchTime's own sheet without the tag: silent too; tagged, a build", async () => {
    const quoted = { text: TEAMS_TEXT, fromMatchTime: true };
    const deps = { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "generate" }) };
    expect(await ask("shuffle them", "balancer", { quoted, deps, botMentioned: false })).toBeNull();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    await ask("shuffle them", "balancer", { quoted, deps });
    expect(teams.handleTeamCommand).toHaveBeenCalledWith(expect.objectContaining({ addressed: true, command: { kind: "reshuffle", sides: [], together: [] } }));
  });

  it("29 Oct: 'Stick keeper. Ali and Habib on one team', tagged: the pairing, as a change", async () => {
    await ask("@Match Time Stick keeper. Ali and Habib on one team", "balancer", {
      deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ pairings: [["Ali", "Habib"]], toMatchTime: true }) },
    });
    expect(teams.handleTeamCommand).toHaveBeenCalledWith(
      expect.objectContaining({ addressed: true, command: { kind: "change", swapSides: false, moves: [], sides: [], together: [["Ali", "Habib"]] } }),
    );
  });

  it("tagged, the extractor's toMatchTime false no longer decides anything: the tag says it was asked", async () => {
    await ask("@Match Time Ali and Habib on one team", "balancer", {
      deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ pairings: [["Ali", "Habib"]], toMatchTime: false }) },
    });
    expect(teams.handleTeamCommand).toHaveBeenCalled();
  });

  it("the extractor is told the truth about the tag", async () => {
    await ask("@Match Time swap Ali and Can", "balancer", { deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ moves: ["Ali", "Can"] }) } });
    expect(requests[1].user).toContain("who tagged the bot");
  });

  it("the list poster asked in a tagged reply to MatchTime: drawn", async () => {
    await ask("poster please", "poster", { quoted: { text: TEAMS_TEXT, fromMatchTime: true } });
    expect(graphics.answerGraphicRequest).toHaveBeenCalledWith({ orgId: "org-fnf", lang: "en", kind: "list", now: NOW });
  });

  it("a team sheet asked for in a tagged reply to MatchTime: drawn", async () => {
    await ask("graphic please", "team_sheet", { quoted: { text: TEAMS_TEXT, fromMatchTime: true } });
    expect(graphics.answerGraphicRequest).toHaveBeenCalledWith({ orgId: "org-fnf", lang: "en", kind: "teams", now: NOW });
  });

  it("'These are the final teams' replying to an EARLIER sheet (routed approve): those teams back, the current ones not approved", async () => {
    sheetHistory.quotedTeamSheet.mockResolvedValue(OLD_SHEET);
    teams.compareQuotedSheet.mockResolvedValue("different");
    teams.handleTeamCommand.mockResolvedValue({ outcome: "teams-restored", replyText: "These are the earlier teams ..." });
    const r = await ask("These are the final teams", "approve", { quoted: TUE_SHEET_POST });
    expect(r).toEqual({ route: "approve", outcome: "teams-restored", replyText: "These are the earlier teams ..." });
    expect(teams.answerTeamsYes).not.toHaveBeenCalled();
    expect(teams.handleTeamCommand).toHaveBeenCalledWith(expect.objectContaining({ command: { kind: "restore" }, quotedSheet: OLD_SHEET, addressed: true }));
  });

  it("a YES replying to a sheet that IS the teams as they stand: approved", async () => {
    sheetHistory.quotedTeamSheet.mockResolvedValue(OLD_SHEET);
    teams.compareQuotedSheet.mockResolvedValue("same");
    const r = await ask("yes", "approve", { quoted: TUE_SHEET_POST });
    expect(r?.outcome).toBe("teams-final");
    expect(teams.answerTeamsYes).toHaveBeenCalled();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
  });

  it("'use these' replying to an earlier sheet (routed balancer): the extractor reads restore, the stored sheet is passed", async () => {
    sheetHistory.quotedTeamSheet.mockResolvedValue(OLD_SHEET);
    teams.handleTeamCommand.mockResolvedValue({ outcome: "teams-restored", replyText: "These are the earlier teams ..." });
    const r = await ask("use these", "balancer", { quoted: TUE_SHEET_POST, deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "restore" }) } });
    expect(r?.outcome).toBe("teams-restored");
    expect(sheetHistory.quotedTeamSheet).toHaveBeenCalledWith("org-fnf", expect.objectContaining({ messageId: "3EB0TUE", fromMatchTime: true }));
    expect(teams.handleTeamCommand).toHaveBeenCalledWith(expect.objectContaining({ command: { kind: "restore" }, quotedSheet: OLD_SHEET }));
  });

  it("a pasted sheet the extractor reads as set: the two sides go to the team code", async () => {
    teams.handleTeamCommand.mockResolvedValue({ outcome: "teams-set", replyText: "These are the teams you sent ..." });
    await ask("Use these\nRed\nAli\nCan\nYellow\nTom\nElvin", "balancer", {
      deps: { routerModel: routeTo("balancer"), extractorModel: teamsFacts({ action: "set", sides: { red: ["Ali", "Can"], yellow: ["Tom", "Elvin"] } }) },
    });
    expect(teams.handleTeamCommand).toHaveBeenCalledWith(expect.objectContaining({ command: { kind: "set", red: ["Ali", "Can"], yellow: ["Tom", "Elvin"] } }));
  });
});

// 2026-11-10 (Kemal): "@Match Time move Monday's game to 8:15" and "@Match
// Time from now on we kick off at 8:15" in HQ. A SCENARIO through the real
// door (`game-move-words.ts`) and the real mover (`activity-kickoff-move.ts`,
// the code the activities page uses), with the router and the admin
// extractor stubbed (what the real model reads is the paid check,
// scripts/live-check-move-game.ts) and the database faked here. Quiet: no
// bot job, nothing for the players' group.
describe("a game's kickoff moved from HQ", () => {
  // Monday 19 October 2026, British Summer Time.
  const MON = new Date("2026-10-19T19:30:00Z"); // 20:30 London
  const MON2 = new Date("2026-10-26T20:30:00Z"); // 20:30 London, GMT
  const THU = new Date("2026-10-22T18:00:00Z"); // 19:00 London
  const deps = (facts: Record<string, unknown>) => ({ routerModel: routeTo("admin_ops"), extractorModel: adminFacts(facts) });
  const botJob = { create: vi.fn(), createMany: vi.fn() };
  const games = (rows: Array<{ id: string; date: Date; act?: [string, string] }>) =>
    // One fake for both reads: the games listed for the model, and the
    // activity's games the weekly change moves.
    dbMock.match.findMany.mockResolvedValue(
      rows.map((r) => ({ id: r.id, date: r.date, attendanceDeadline: new Date(r.date.getTime() - 5 * 3600_000), activity: { id: r.act?.[0] ?? "vets", name: r.act?.[1] ?? "Monday Vets" } })),
    );
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
    (dbMock as unknown as { botJob: typeof botJob }).botJob = { ...dbMock.botJob, ...botJob } as never;
    dbMock.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(dbMock));
    games([{ id: "m-mon", date: MON }, { id: "m-mon2", date: MON2 }]);
    dbMock.match.findFirst.mockResolvedValue({ id: "m-mon", date: MON, attendanceDeadline: new Date(MON.getTime() - 5 * 3600_000), status: "UPCOMING" });
    dbMock.match.updateMany.mockResolvedValue({ count: 1 });
    dbMock.activity.findMany.mockResolvedValue([{ id: "vets", name: "Monday Vets" }]);
    dbMock.activity.findFirst.mockResolvedValue({ id: "vets", name: "Monday Vets", dayOfWeek: 1, time: "20:30", feeSplitTotal: false, venue: "Goals" });
    dbMock.activity.update.mockResolvedValue({});
    dbMock.tentativeAvailability.updateMany.mockResolvedValue({ count: 0 });
    dbMock.poolOffer.updateMany.mockResolvedValue({ count: 0 });
  });

  it("an organiser's \"move Monday's game to 8:15\": the model is shown the games, the game moves, and the reply says the players' group was not told", async () => {
    const r = await ask("@Match Time move Monday's game to 8:15", "admin_ops", { deps: deps({ action: "move_game", game: 1, newDay: "", newTime: "20:15", everyWeek: false, toMatchTime: true }) });
    const extraction = requests.find((q) => q.label === "extractor:admin");
    expect(extraction?.user).toContain(
      "GAMES TO COME (the club's games still to be played, numbered):\n  1. Monday 19 October 2026 at 20:30 (Monday Vets)\n  2. Monday 26 October 2026 at 20:30 (Monday Vets)",
    );
    expect(dbMock.match.updateMany).toHaveBeenCalledWith({
      where: { id: "m-mon", date: MON, status: { in: ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] } },
      data: { date: new Date("2026-10-19T19:15:00Z"), attendanceDeadline: new Date("2026-10-19T14:15:00Z") },
    });
    expect(partnerAsk.asksFollowMovedKickoff).toHaveBeenCalledWith(dbMock, { matchId: "m-mon", askerOrgId: "org-fnf", kickoff: new Date("2026-10-19T19:15:00Z") });
    expect(r).toEqual({
      route: "admin_ops",
      outcome: "hq-game-move-moved",
      replyText: "✅ Done: the game on Mon 19 Oct is now at 20:15 (it was 20:30).\nI haven't posted anything in the players' group.",
    });
    expect(botJob.create).not.toHaveBeenCalled();
    expect(botJob.createMany).not.toHaveBeenCalled();
  });

  it("\"from now on we kick off at 8:15\": the weekly game's time, through the edit form's checks, and its games with it", async () => {
    const r = await ask("@Match Time from now on we kick off at 8:15", "admin_ops", { deps: deps({ action: "move_game", game: 1, newDay: "", newTime: "20:15", everyWeek: true, toMatchTime: true }) });
    expect(dbMock.activity.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "vets", orgId: "org-fnf" } }));
    expect(dbMock.activity.update).toHaveBeenCalledWith({ where: { id: "vets" }, data: { time: "20:15" } });
    expect(r?.outcome).toBe("hq-game-move-weekly-moved");
    expect(r?.replyText).toMatch(/^✅ Done: \*Monday Vets\* kicks off at 20:15 every Monday from now on\.\nMoved: /);
    expect(botJob.create).not.toHaveBeenCalled();
  });

  it("in Turkish, for a Turkish club", async () => {
    const r = await ask("@Match Time pazartesi maçını 20:15'e al", "admin_ops", {
      org: { ...ORG, language: "tr" },
      deps: deps({ action: "move_game", game: 1, newDay: "", newTime: "20:15", everyWeek: false, toMatchTime: true }),
    });
    expect(r?.replyText).toBe("✅ Tamam: 19 Ekim Pazartesi maçının saati artık 20:15 (önceden 20:30).\nOyuncu grubuna bir şey yazmadım.");
  });

  it("two weekly games and none named: one question, recorded in HQ so the answer has its context; nothing moved", async () => {
    games([{ id: "m-mon", date: MON }, { id: "m-thu", date: THU, act: ["sevens", "Thursday 7s"] }]);
    dbMock.activity.findMany.mockResolvedValue([{ id: "vets", name: "Monday Vets" }, { id: "sevens", name: "Thursday 7s" }]);
    const r = await ask("@Match Time move the game to 8:15", "admin_ops", { deps: deps({ action: "move_game", game: 0, newDay: "", newTime: "20:15", everyWeek: false, toMatchTime: true }) });
    expect(r?.outcome).toBe("hq-game-move-which");
    expect(r?.replyText).toBe(
      "Which game shall I move to 20:15: Mon 19 Oct 20:30 (Monday Vets) or Thu 22 Oct 19:00 (Thursday 7s)? Tag me again and name the day, for example *@Match Time move Monday's game to 20:15*.",
    );
    expect(hqLog.recordMatchTimeLine).toHaveBeenCalledWith({ orgId: "org-fnf", idPrefix: "mt:said:game-move:", text: r?.replyText, now: NOW });
    expect(dbMock.match.updateMany).not.toHaveBeenCalled();
  });

  it("a member of HQ who is not an organiser: the one line naming who can, nothing read or moved", async () => {
    const r = await ask("@Match Time move Monday's game to 8:15", "admin_ops", {
      deps: deps({ action: "move_game", game: 1, newTime: "20:15", toMatchTime: true }),
      organiser: false,
      senderUserId: "u-2",
    });
    expect(r?.outcome).toBe("hq-only-organisers");
    expect(dbMock.match.updateMany).not.toHaveBeenCalled();
    expect(dbMock.activity.update).not.toHaveBeenCalled();
  });

  it("untagged: the organisers' own talk, nothing read, moved or said", async () => {
    const r = await ask("move Monday's game to 8:15?", "admin_ops", { botMentioned: false, deps: deps({ action: "move_game", game: 1, newTime: "20:15", toMatchTime: true }) });
    expect(r).toBeNull();
    expect(requests).toHaveLength(0);
    expect(dbMock.match.updateMany).not.toHaveBeenCalled();
  });
});

// 2026-11-16 (Vets): ONE message with several instructions. HQ had the same
// one-route limit as the players' group; each part is now done by its own
// case, in order (the format, who plays, the teams), as ONE reply.
describe("several instructions in one HQ message", () => {
  const INCIDENT = "@Match Time switch to 7aside, take Luca to bench, Zak is IN and then make the teams";
  const routeWithAlso = (route: string, also: string[]) => model(() => ({ routes: [{ id: "wa-9", route, also }] }));
  // Each extractor answers for its own part of the same message.
  const byExtractor = model((req) =>
    req.label === "extractor:admin"
      ? { action: "switch_format", payerRef: "", count: 0, coveredRefs: [], phrase: "", note: "", lookbackMatches: 0, size: 7, aSide: true, toMatchTime: true }
      : { action: "generate", includeRefs: [], teamNames: [], swaps: [], moves: [], pairings: [], sides: { red: [], yellow: [] }, toMatchTime: true },
  );
  beforeEach(() => {
    dbMock.adminTeamProposal.findFirst.mockResolvedValue(null);
    hqLog.hqLogSince.mockResolvedValue([]);
    switchWords.applySwitchFormatWords.mockReset();
    switchWords.applySwitchFormatWords.mockResolvedValue({ outcome: "format-switched", replyText: "✅ Done: Monday is 7-a-side now, 14 places." });
    squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done: Luca on the bench, Zak in." });
    teams.handleTeamCommand.mockResolvedValue({ outcome: "teams-proposed", replyText: "📝 *Proposed teams* ..." });
  });

  it("the incident: the switch, the squad change and the teams, in that order, in one reply", async () => {
    const r = await ask(INCIDENT, "other_att", { deps: { routerModel: routeWithAlso("other_att", ["balancer", "admin_ops"]), extractorModel: byExtractor } });
    expect(switchWords.applySwitchFormatWords).toHaveBeenCalledWith(expect.objectContaining({ perSide: 7, via: "hq", explicit: true }));
    expect(squad.handleAdminSquadChange).toHaveBeenCalledTimes(1);
    expect(teams.handleTeamCommand).toHaveBeenCalledTimes(1);
    // The order the parts were done in.
    const order = [
      switchWords.applySwitchFormatWords.mock.invocationCallOrder[0],
      squad.handleAdminSquadChange.mock.invocationCallOrder[0],
      teams.handleTeamCommand.mock.invocationCallOrder[0],
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(r).toEqual({
      route: "other_att",
      outcome: "hq-format-switched+squad-changed+teams-proposed",
      replyText: "✅ Done: Monday is 7-a-side now, 14 places.\n\nDone: Luca on the bench, Zak in.\n\n📝 *Proposed teams* ...",
    });
  });

  it("a member who is not an organiser: the switch and the teams are refused in words, nothing changed there", async () => {
    const r = await ask(INCIDENT, "other_att", {
      organiser: false,
      senderUserId: "u-2",
      deps: { routerModel: routeWithAlso("other_att", ["admin_ops", "balancer"]), extractorModel: byExtractor },
    });
    expect(switchWords.applySwitchFormatWords).not.toHaveBeenCalled();
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
    expect(r?.outcome).toContain("hq-only-organisers");
    // One reply; a refusal two parts both gave is said once.
    expect(r?.replyText).toBe("Only Hamzah or Raihan can do that.\n\nOnly Hamzah or Raihan can make the teams.");
  });

  it("a part that did nothing is named in one plain line", async () => {
    const r = await ask(INCIDENT, "other_att", {
      deps: { routerModel: routeWithAlso("other_att", ["admin_ops"]), extractorModel: adminFacts({ action: "other" }) },
    });
    expect(r?.replyText).toContain("Done: Luca on the bench, Zak in.");
    expect(r?.replyText).toContain("I can't do that from this group.");
  });

  it("one instruction: exactly the one case, as before", async () => {
    const r = await ask("@Match Time make it 7 aside", "admin_ops", { deps: { routerModel: routeTo("admin_ops"), extractorModel: byExtractor } });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-format-switched", replyText: "✅ Done: Monday is 7-a-side now, 14 places." });
    expect(teams.handleTeamCommand).not.toHaveBeenCalled();
  });

  // Review of #613, item 2: the squad part already answered the question.
  it("FNF's \"Glazers is out now. @Match Time what is the list?\": the question is answered ONCE", async () => {
    squad.handleAdminSquadChange.mockResolvedValue({ handled: true, outcome: "squad-changed", replyText: "Done: Glazers out.", alsoAsks: true });
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-answered", replyText: "The list: 13 of 14." });
    const r = await ask("Glazers is out now.\n\n@Match Time what is the list?", "other_att", {
      deps: { routerModel: routeWithAlso("other_att", ["question"]), extractorModel: byExtractor },
    });
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalledTimes(1);
    expect(r?.replyText).toBe("Done: Glazers out.\n\nThe list: 13 of 14.");
  });

  // Item 3: a YES to what is waiting runs first, so a pasted list is applied
  // before the teams are built on it.
  it("a YES to a pending pasted list and \"make the teams\": the list is applied BEFORE the teams", async () => {
    dbMock.adminSquadProposal.findFirst.mockResolvedValue({ waMessageId: "wa-paste", createdAt: ASKED, proposedByUserId: "u-admin" });
    hqLog.hqLogSince.mockResolvedValue([mtRow(ASKED, "list:wa-paste", "Adding: Bilal. Say *@Match Time YES* to apply.")]);
    // The HQ squad reader reads this message as about the teams.
    paste.readHqSquad.mockResolvedValue(read({ kind: "teams" }));
    const r = await ask("@Match Time yes, and make the teams", "balancer", {
      deps: { routerModel: routeWithAlso("balancer", ["approve"]), extractorModel: byExtractor },
    });
    expect(paste.answerSquadPasteYes).toHaveBeenCalledTimes(1);
    expect(teams.handleTeamCommand).toHaveBeenCalledTimes(1);
    expect(paste.answerSquadPasteYes.mock.invocationCallOrder[0]).toBeLessThan(teams.handleTeamCommand.mock.invocationCallOrder[0]);
    expect(r?.replyText).toBe("Done.\n\n📝 *Proposed teams* ...");
  });

  // Item 7: a part with nothing to do says nothing when another part acted.
  it("a squad part with nothing to change adds no \"didn't catch that\" and asks no question when the switch was done", async () => {
    squad.handleAdminSquadChange.mockResolvedValue({ handled: false, why: "not-a-squad-change" });
    const r = await ask(INCIDENT, "other_att", { deps: { routerModel: routeWithAlso("other_att", ["admin_ops"]), extractorModel: byExtractor } });
    expect(r).toEqual({ route: "other_att", outcome: "hq-format-switched", replyText: "✅ Done: Monday is 7-a-side now, 14 places." });
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
  });

  // Review of #617, item 1: a part with no action inside a several-
  // instruction message is not a dead end. The unified answer would say
  // NOT DONE beside "Done: Luca on the bench".
  it("an admin part read as 'other' beside a squad change: no unified answer, the squad reply", async () => {
    const otherAdmin = model((req) =>
      req.label === "extractor:admin"
        ? { action: "other", payerRef: "", count: 0, coveredRefs: [], phrase: "", note: "", lookbackMatches: 0, toMatchTime: true }
        : { action: "generate", includeRefs: [], teamNames: [], swaps: [], moves: [], pairings: [], sides: { red: [], yellow: [] }, toMatchTime: true },
    );
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-dead-end-answered", replyText: "NOT DONE answer" });
    const r = await ask(INCIDENT, "other_att", { deps: { routerModel: routeWithAlso("other_att", ["admin_ops"]), extractorModel: otherAdmin } });
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    expect(r?.replyText).not.toContain("NOT DONE answer");
    expect(r?.replyText).toContain("Done: Luca on the bench, Zak in.");
  });

  it("a score part that is not a score beside a squad change: no unified answer", async () => {
    hqScore.answerHqScore.mockResolvedValue({ outcome: "hq-not-understood", replyText: "I didn't catch what you'd like me to do." });
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-dead-end-answered", replyText: "NOT DONE answer" });
    const r = await ask(INCIDENT, "other_att", { deps: { routerModel: routeWithAlso("other_att", ["score"]), extractorModel: byExtractor } });
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
    expect(r?.replyText).toContain("Done: Luca on the bench, Zak in.");
  });

  it("no part did anything: the unified answer, once", async () => {
    squad.handleAdminSquadChange.mockResolvedValue({ handled: false, why: "not-a-squad-change" });
    switchWords.applySwitchFormatWords.mockResolvedValue({ outcome: "format-not-a-suggestion", replyText: null });
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-dead-end-answered", replyText: "Which of those would you like first?" });
    const r = await ask(INCIDENT, "other_att", { deps: { routerModel: routeWithAlso("other_att", ["admin_ops"]), extractorModel: byExtractor } });
    expect(r?.replyText).toBe("Which of those would you like first?");
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalledTimes(1);
    expect(hqQuestion.answerHqQuestion.mock.calls[0][0]).toMatchObject({ deadEnd: { why: null } });
  });
});

// 2026-11-17: a tagged message HQ has no action for got a canned line ("I
// can't do that from this group", "I didn't catch what you'd like me to
// do"). It is handed to the unified answer
// (`answerHqQuestion` with `deadEnd`), told NOT DONE and shown the HQ menu;
// the canned line is only the fallback when that answer fails.
describe("a dead end in HQ goes to the unified answer", () => {
  const ANSWER = "I can't book pitches. I can cancel or move a game, or ask the partner clubs for players: tag me and say which.";
  const on = {};

  it("admin_ops read as 'other': the unified answer, not the one line", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-dead-end-answered", replyText: ANSWER });
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "other" }) };
    const r = await ask("@Match Time book the pitch for Friday", "admin_ops", { deps, ...on });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-dead-end-answered", replyText: ANSWER });
    expect(hqQuestion.answerHqQuestion).toHaveBeenCalledTimes(1);
    // Why, as the players' group passes it (review of #626).
    expect(hqQuestion.answerHqQuestion.mock.calls[0][0]).toMatchObject({ deadEnd: { why: ADMIN_NO_ACTION_WHY }, messageId: "wa-9" });
    expect(hqLog.recordMatchTimeLine).not.toHaveBeenCalled();
  });

  it("the unified answer fails: the one line, as before", async () => {
    hqQuestion.answerHqQuestion.mockResolvedValue(null);
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "other" }) };
    const r = await ask("@Match Time book the pitch for Friday", "admin_ops", { deps, ...on });
    expect(r).toEqual({ route: "admin_ops", outcome: "hq-not-here", replyText: "I can't do that from this group." });
  });

  it("an admin action done elsewhere but not from HQ keeps its one line: it says where it is done", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "reminder" }) };
    const r = await ask("@Match Time remind me on Monday", "admin_ops", { deps, ...on });
    expect(r?.outcome).toBe("hq-not-here");
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
  });

  it("a tagged score message that is not a score: the unified answer", async () => {
    hqScore.answerHqScore.mockResolvedValue({ outcome: "hq-not-understood", replyText: "I didn't catch what you'd like me to do." });
    hqQuestion.answerHqQuestion.mockResolvedValue({ outcome: "hq-dead-end-answered", replyText: "There's no game waiting for a score." });
    const r = await ask("@Match Time bibs 9 no bibs 4", "score", on);
    expect(r?.replyText).toBe("There's no game waiting for a score.");
    expect(hqQuestion.answerHqQuestion.mock.calls[0][0]).toMatchObject({ deadEnd: { why: SCORE_NOT_READ_WHY } });
  });

  it("untagged: silent, nothing asked", async () => {
    const deps = { routerModel: routeTo("admin_ops"), extractorModel: adminFacts({ action: "other" }) };
    expect(await ask("book the pitch for Friday", "admin_ops", { deps, botMentioned: false, ...on })).toBeNull();
    expect(hqQuestion.answerHqQuestion).not.toHaveBeenCalled();
  });
});
