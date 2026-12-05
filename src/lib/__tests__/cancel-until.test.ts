/**
 * NO GAMES UNTIL A DECLARED DATE (2026-12-05, Monday night vets): the range
 * cancel and lifting it. Every game goes through the single cancel's own
 * core (`cancelMatchById`, mocked here and asserted), the pause is written on
 * the fixture's activities, and ONE players' group post covers the range.
 * The database is mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  organisation: { findUnique: vi.fn() },
  activity: { findMany: vi.fn(), updateMany: vi.fn() },
  match: { findMany: vi.fn() },
  botJob: { create: vi.fn() },
  sentNotification: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));
const core = vi.hoisted(() => ({ cancelMatchById: vi.fn(), restoreMatchById: vi.fn() }));
vi.mock("@/lib/match-cancel", () => core);
const breaks = vi.hoisted(() => ({ applySeasonBreakWords: vi.fn() }));
vi.mock("@/lib/season-break-words", () => breaks);

import { applyCancelUntilWords, cancelUntil, liftPause, pauseCancelKey } from "../cancel-until";

// Sat 5 Dec 2026, 21:18 London.
const NOW = new Date("2026-12-05T21:18:00Z");
const at = (iso: string) => new Date(iso);
const VETS = { id: "act-vets", name: "Monday Vets", dayOfWeek: 1, time: "21:00", venue: "Goals", pausedUntil: null as Date | null };
const FRI = { id: "act-fri", name: "Friday 7s", dayOfWeek: 5, time: "20:30", venue: "Powerleague", pausedUntil: null as Date | null };

const org = (over: Record<string, unknown> = {}) => ({ language: "en", squadMode: "weekly", seasonBreakMonths: [], ...over });
const vetsMatches = () => [
  { id: "dec07", date: at("2026-12-07T21:00:00Z"), status: "TEAMS_GENERATED" },
  { id: "dec14", date: at("2026-12-14T21:00:00Z"), status: "UPCOMING" },
  { id: "dec21", date: at("2026-12-21T21:00:00Z"), status: "UPCOMING" },
  { id: "dec28", date: at("2026-12-28T21:00:00Z"), status: "UPCOMING" },
];

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.organisation.findUnique.mockResolvedValue(org());
  dbMock.activity.findMany.mockResolvedValue([VETS]);
  dbMock.activity.updateMany.mockResolvedValue({ count: 1 });
  dbMock.match.findMany.mockResolvedValue(vetsMatches());
  dbMock.botJob.create.mockResolvedValue({});
  dbMock.sentNotification.create.mockResolvedValue({});
  dbMock.sentNotification.findMany.mockResolvedValue([]);
  dbMock.sentNotification.deleteMany.mockResolvedValue({ count: 0 });
  core.cancelMatchById.mockImplementation(async (id: string) => ({
    kind: "cancelled",
    activityName: "Monday Vets",
    date: vetsMatches().find((m) => m.id === id)!.date,
    creditedGames: 0,
  }));
  core.restoreMatchById.mockImplementation(async () => ({ kind: "restored", activityName: "Monday Vets", date: at("2027-01-04T21:00:00Z"), past: false }));
  breaks.applySeasonBreakWords.mockResolvedValue({ outcome: "season-break-set", replyText: "✅ Football is back in January." });
});

describe("cancelUntil", () => {
  it("the vets' case: every game to come up to 11 Jan through the single cancel's core, quietly; the pause written; ONE group post", async () => {
    const r = await cancelUntil({ orgId: "org1", untilDate: "2027-01-11", now: NOW });
    expect(r).toMatchObject({ kind: "done", activityName: "Monday Vets", untilKey: "2027-01-11", creditedGames: 0 });
    if (r.kind !== "done") throw new Error("not done");
    expect(r.cancelled.map((d) => d.toISOString())).toEqual(vetsMatches().map((m) => m.date.toISOString()));
    expect(r.resumes?.toISOString()).toBe("2027-01-18T21:00:00.000Z");
    // The same core a single cancel uses, one game at a time, its own post off.
    expect(core.cancelMatchById.mock.calls.map((c) => c[0])).toEqual(["dec07", "dec14", "dec21", "dec28"]);
    for (const c of core.cancelMatchById.mock.calls) expect(c[1]).toEqual({ now: NOW, announce: false });
    expect(dbMock.activity.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["act-vets"] } }, data: { pausedUntil: new Date("2027-01-11T00:00:00.000Z") } });
    // Each game it called off is marked, so lifting the pause can put it back.
    expect(dbMock.sentNotification.create.mock.calls.map((c) => c[0].data.key)).toEqual(["dec07", "dec14", "dec21", "dec28"].map(pauseCancelKey));
    // The fixture's games only, to the end of the declared London day.
    expect(dbMock.match.findMany.mock.calls[0][0].where).toMatchObject({
      isHistorical: false,
      activity: { orgId: "org1", dayOfWeek: 1, venue: "Goals" },
      date: { gt: NOW, lt: new Date("2027-01-12T00:00:00.000Z") },
    });
    expect(dbMock.botJob.create).toHaveBeenCalledTimes(1);
    const post = dbMock.botJob.create.mock.calls[0][0].data;
    expect(post).toMatchObject({ orgId: "org1", kind: "group" });
    expect(post.text).toBe(
      "❌ *No Monday Vets games until Mon 11 Jan*\n\nOff:\n• Mon 7 Dec\n• Mon 14 Dec\n• Mon 21 Dec\n• Mon 28 Dec\n\nWe're back on Mon 18 Jan at 21:00. See you then! 👋",
    );
  });

  it("a monthly club: the credits the single cancels wrote are said once, in the same post", async () => {
    dbMock.organisation.findUnique.mockResolvedValue(org({ squadMode: "monthly" }));
    core.cancelMatchById.mockImplementation(async (id: string) => ({ kind: "cancelled", activityName: "Monday Vets", date: vetsMatches().find((m) => m.id === id)!.date, creditedGames: 1 }));
    const r = await cancelUntil({ orgId: "org1", untilDate: "2026-12-14", now: NOW });
    expect(r).toMatchObject({ kind: "done", creditedGames: 2 });
    expect(dbMock.botJob.create.mock.calls[0][0].data.text).toMatch(/\n.*credit/i);
  });

  it("a game another door already cancelled, or one the core refuses, is not listed", async () => {
    core.cancelMatchById.mockImplementation(async (id: string) => (id === "dec07" ? { kind: "already" } : { kind: "cancelled", activityName: "Monday Vets", date: vetsMatches().find((m) => m.id === id)!.date }));
    const r = await cancelUntil({ orgId: "org1", untilDate: "2026-12-14", now: NOW });
    if (r.kind !== "done") throw new Error("not done");
    expect(r.cancelled.map((d) => d.toISOString())).toEqual(["2026-12-14T21:00:00.000Z"]);
    expect(dbMock.sentNotification.create).toHaveBeenCalledTimes(1);
  });

  it("no games made yet in the range (January): the pause alone, and the players are still told", async () => {
    dbMock.match.findMany.mockResolvedValue([]);
    const r = await cancelUntil({ orgId: "org1", untilDate: "2027-01-31", now: NOW });
    expect(r).toMatchObject({ kind: "done", cancelled: [] });
    expect(core.cancelMatchById).not.toHaveBeenCalled();
    expect(dbMock.activity.updateMany).toHaveBeenCalled();
    expect(dbMock.botJob.create.mock.calls[0][0].data.text).toContain("We're back on Mon 1 Feb at 21:00");
  });

  it("said again with nothing new: unchanged, nothing posted", async () => {
    dbMock.activity.findMany.mockResolvedValue([{ ...VETS, pausedUntil: new Date("2027-01-11T00:00:00.000Z") }]);
    dbMock.match.findMany.mockResolvedValue([]);
    const r = await cancelUntil({ orgId: "org1", untilDate: "2027-01-11", now: NOW });
    expect(r).toMatchObject({ kind: "unchanged", untilKey: "2027-01-11" });
    expect(dbMock.activity.updateMany).not.toHaveBeenCalled();
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
  });

  it("no date, or one that cannot be used: nothing written", async () => {
    expect(await cancelUntil({ orgId: "org1", untilDate: null, now: NOW })).toEqual({ kind: "ask-date" });
    expect(await cancelUntil({ orgId: "org1", untilDate: "2026-11-30", now: NOW })).toEqual({ kind: "bad-date", error: "past" });
    expect(dbMock.activity.updateMany).not.toHaveBeenCalled();
    expect(core.cancelMatchById).not.toHaveBeenCalled();
  });

  it("two weekly games and no day named: asks which; the day named picks one; the web names the activity", async () => {
    dbMock.activity.findMany.mockResolvedValue([VETS, FRI]);
    expect(await cancelUntil({ orgId: "org1", untilDate: "2027-01-11", now: NOW })).toEqual({ kind: "which", options: ["Monday Vets", "Friday 7s"] });
    expect(dbMock.activity.updateMany).not.toHaveBeenCalled();
    dbMock.match.findMany.mockResolvedValue([]);
    await cancelUntil({ orgId: "org1", untilDate: "2027-01-11", dayPhrase: "Friday", now: NOW });
    expect(dbMock.activity.updateMany).toHaveBeenLastCalledWith({ where: { id: { in: ["act-fri"] } }, data: expect.anything() });
    await cancelUntil({ orgId: "org1", untilDate: "2027-01-11", activityId: "act-vets", now: NOW });
    expect(dbMock.activity.updateMany).toHaveBeenLastCalledWith({ where: { id: { in: ["act-vets"] } }, data: expect.anything() });
  });

  it("two formats of one weekly game are paused together", async () => {
    dbMock.activity.findMany.mockResolvedValue([VETS, { ...VETS, id: "act-vets-6s", name: "Monday Vets 6s" }]);
    await cancelUntil({ orgId: "org1", untilDate: "2027-01-11", now: NOW });
    expect(dbMock.activity.updateMany.mock.calls[0][0].where).toEqual({ id: { in: ["act-vets", "act-vets-6s"] } });
  });

  it("a Turkish club: the post in Turkish", async () => {
    dbMock.organisation.findUnique.mockResolvedValue(org({ language: "tr" }));
    await cancelUntil({ orgId: "org1", untilDate: "2026-12-07", now: NOW });
    expect(dbMock.botJob.create.mock.calls[0][0].data.text).toMatch(/^❌ \*7 Aralık Pazartesi tarihine kadar Monday Vets maçı yok\*/);
  });
});

describe("liftPause", () => {
  beforeEach(() => {
    dbMock.activity.findMany.mockResolvedValue([{ ...VETS, pausedUntil: new Date("2027-01-31T00:00:00.000Z") }]);
    dbMock.match.findMany.mockResolvedValue([
      { id: "jan04", date: at("2027-01-04T21:00:00Z"), status: "CANCELLED" },
      { id: "dec28", date: at("2026-12-28T21:00:00Z"), status: "CANCELLED" },
      { id: "jan11", date: at("2027-01-11T21:00:00Z"), status: "CANCELLED" },
    ]);
  });

  it("back from 4 Jan: the pause ends on 3 Jan; games the range called off from then on come back through the single restore, quietly; ONE post", async () => {
    // jan11 was cancelled by hand (no mark): left as it is.
    dbMock.sentNotification.findMany.mockResolvedValue([{ key: pauseCancelKey("jan04") }, { key: pauseCancelKey("dec28") }]);
    const r = await liftPause({ orgId: "org1", backFrom: "2027-01-04", now: NOW });
    expect(r).toMatchObject({ kind: "lifted", activityName: "Monday Vets" });
    expect(dbMock.activity.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["act-vets"] } }, data: { pausedUntil: new Date("2027-01-03T00:00:00.000Z") } });
    expect(core.restoreMatchById.mock.calls).toEqual([["jan04", NOW, { announce: false }]]);
    expect(dbMock.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: { in: [pauseCancelKey("jan04")] } } });
    expect(dbMock.botJob.create).toHaveBeenCalledTimes(1);
    expect(dbMock.botJob.create.mock.calls[0][0].data.text).toContain("✅ *Games are back*: Monday Vets from Mon 4 Jan at 21:00.");
  });

  it("the break is over (no day): the pause cleared", async () => {
    const r = await liftPause({ orgId: "org1", backFrom: null, now: NOW });
    expect(r).toMatchObject({ kind: "lifted" });
    expect(dbMock.activity.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["act-vets"] } }, data: { pausedUntil: null } });
  });

  it("back from a day after the pause ends, or no pause at all: nothing written", async () => {
    expect(await liftPause({ orgId: "org1", backFrom: "2027-02-08", now: NOW })).toMatchObject({ kind: "unchanged" });
    dbMock.activity.findMany.mockResolvedValue([VETS]);
    expect(await liftPause({ orgId: "org1", backFrom: null, now: NOW })).toEqual({ kind: "no-pause" });
    expect(dbMock.activity.updateMany).not.toHaveBeenCalled();
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
  });
});

describe("applyCancelUntilWords", () => {
  it("cancel: the organiser's reply lists the dates and when games resume", async () => {
    const r = await applyCancelUntilWords({ orgId: "org1", mode: "cancel", untilDate: "2026-12-14", backFrom: null, dayPhrase: null, lang: "en", now: NOW });
    expect(r).toEqual({
      outcome: "cancel-until-done",
      posted: true,
      changed: true,
      replyText: "✅ Done: no *Monday Vets* games until Mon 14 Dec.\nCancelled: Mon 7 Dec, Mon 14 Dec.\nGames resume on Mon 21 Dec at 21:00. I've told the players' group.",
    });
  });

  it("cancel with no clear date ('January or February'): asks, does nothing", async () => {
    const r = await applyCancelUntilWords({ orgId: "org1", mode: "cancel", untilDate: null, backFrom: null, dayPhrase: null, lang: "en", now: NOW });
    expect(r).toMatchObject({ outcome: "cancel-until-ask-date", posted: false });
    expect(r.replyText).toContain("Until which date?");
    expect(core.cancelMatchById).not.toHaveBeenCalled();
  });

  it("restore in a monthly club: the season break months from then on are lifted too, by the months page's own writer", async () => {
    dbMock.organisation.findUnique.mockResolvedValue(org({ squadMode: "monthly", seasonBreakMonths: ["2026-12", "2027-01", "2027-02"] }));
    const r = await applyCancelUntilWords({ orgId: "org1", mode: "restore", untilDate: null, backFrom: "2027-01-15", dayPhrase: null, lang: "en", now: NOW });
    expect(breaks.applySeasonBreakWords).toHaveBeenCalledWith({ orgId: "org1", breakMonths: [], playMonths: ["2027-01", "2027-02"], lang: "en", now: NOW });
    expect(r).toMatchObject({ outcome: "season-break-set", replyText: "✅ Football is back in January.", posted: false, changed: true });
  });

  it("restore with nothing to lift: says so", async () => {
    const r = await applyCancelUntilWords({ orgId: "org1", mode: "restore", untilDate: null, backFrom: null, dayPhrase: null, lang: "en", now: NOW });
    expect(r).toEqual({ outcome: "cancel-until-no-pause", posted: false, changed: false, replyText: "There's no break set, so the games are on as usual." });
    expect(breaks.applySeasonBreakWords).not.toHaveBeenCalled();
  });
});
