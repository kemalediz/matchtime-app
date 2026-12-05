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
  match: { findMany: vi.fn(), findUnique: vi.fn() },
  botJob: { create: vi.fn() },
  sentNotification: { create: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  squadMonth: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  squadMonthMember: { findMany: vi.fn() },
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));
const core = vi.hoisted(() => ({ cancelMatchById: vi.fn(), restoreMatchById: vi.fn() }));
vi.mock("@/lib/match-cancel", () => core);
const breaks = vi.hoisted(() => ({ applySeasonBreakWords: vi.fn() }));
vi.mock("@/lib/season-break-words", () => breaks);
const coverage = vi.hoisted(() => ({ setMonthMemberCoverage: vi.fn() }));
vi.mock("@/lib/month-member-coverage", () => coverage);

import { afterPauseGameRestored, applyCancelUntilWords, cancelUntil, liftPause, pauseCancelKey, pauseUncountedKey } from "../cancel-until";

/** The range's marks, as the database would hold them (written by the core, in its own transaction). */
const marks = new Set<string>();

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

/** Every Monday from 7 Dec to 11 Jan, for a pause already in place. */
const ALL = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"].map((d) => ({
  id: `m${d}`,
  date: at(`${d}T21:00:00Z`),
}));

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.organisation.findUnique.mockResolvedValue(org());
  dbMock.activity.findMany.mockResolvedValue([VETS]);
  dbMock.activity.updateMany.mockResolvedValue({ count: 1 });
  dbMock.match.findMany.mockResolvedValue(vetsMatches());
  dbMock.botJob.create.mockResolvedValue({});
  dbMock.sentNotification.create.mockResolvedValue({});
  marks.clear();
  dbMock.sentNotification.findMany.mockImplementation(async (a: { where: { key: { in: string[] } } }) => a.where.key.in.filter((k) => marks.has(k)).map((key) => ({ key })));
  dbMock.sentNotification.findUnique.mockResolvedValue(null);
  dbMock.sentNotification.deleteMany.mockResolvedValue({ count: 0 });
  dbMock.$transaction.mockImplementation(async (a: unknown) => (Array.isArray(a) ? Promise.all(a) : (a as (tx: unknown) => unknown)(dbMock)));
  dbMock.$executeRaw.mockResolvedValue(0);
  core.cancelMatchById.mockImplementation(async (id: string, opts: { mark?: { key: string } }) => {
    if (opts?.mark) marks.add(opts.mark.key);
    return { kind: "cancelled", activityName: "Monday Vets", date: vetsMatches().find((m) => m.id === id)!.date, creditedGames: 0 };
  });
  core.restoreMatchById.mockImplementation(async (id: string) => {
    marks.delete(pauseCancelKey(id));
    return { kind: "restored", activityName: "Monday Vets", date: ALL.find((m) => m.id === id)?.date ?? at("2027-01-04T21:00:00Z"), past: false };
  });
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
    // Each game it calls off is marked IN the core's own transaction, so
    // lifting the pause can put back exactly those (review, item 4).
    for (const c of core.cancelMatchById.mock.calls) expect(c[1]).toEqual({ now: NOW, announce: false, mark: { key: pauseCancelKey(c[0]), kind: "cancel-until" } });
    expect(dbMock.sentNotification.create).not.toHaveBeenCalled();
    expect(dbMock.activity.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["act-vets"] } }, data: { pausedUntil: new Date("2027-01-11T00:00:00.000Z") } });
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
    core.cancelMatchById.mockImplementation(async (id: string, opts: { mark?: { key: string } }) => {
      if (id === "dec07") return { kind: "already" };
      if (opts?.mark) marks.add(opts.mark.key);
      return { kind: "cancelled", activityName: "Monday Vets", date: vetsMatches().find((m) => m.id === id)!.date };
    });
    const r = await cancelUntil({ orgId: "org1", untilDate: "2026-12-14", now: NOW });
    if (r.kind !== "done") throw new Error("not done");
    expect(r.cancelled.map((d) => d.toISOString())).toEqual(["2026-12-14T21:00:00.000Z"]);
    expect([...marks]).toEqual([pauseCancelKey("dec14")]);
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
      note: null,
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

  // Review, item 5: "back mid January" lifts January and the break months
  // running on from it, never a July break (nor December, still off).
  it("restore: only the break months from the day back's month, running on from it", async () => {
    dbMock.organisation.findUnique.mockResolvedValue(org({ squadMode: "monthly", seasonBreakMonths: ["2026-12", "2027-01", "2027-07"] }));
    await applyCancelUntilWords({ orgId: "org1", mode: "restore", untilDate: null, backFrom: "2027-01-15", dayPhrase: null, lang: "en", now: NOW });
    expect(breaks.applySeasonBreakWords).toHaveBeenCalledWith(expect.objectContaining({ playMonths: ["2027-01"] }));
  });

  // Review, nit: the players' group hears the break-months line too.
  it("a lift that also lifts break months: the break line is the note, for a door whose post is the announcement", async () => {
    dbMock.organisation.findUnique.mockResolvedValue(org({ squadMode: "monthly", seasonBreakMonths: ["2027-01"] }));
    dbMock.activity.findMany.mockResolvedValue([{ ...VETS, pausedUntil: new Date("2027-01-31T00:00:00.000Z") }]);
    dbMock.match.findMany.mockResolvedValue([]);
    const r = await applyCancelUntilWords({ orgId: "org1", mode: "restore", untilDate: null, backFrom: "2027-01-15", dayPhrase: null, lang: "en", now: NOW });
    expect(r).toMatchObject({ outcome: "cancel-until-lifted", posted: true, note: "✅ Football is back in January." });
  });

  it("restore with nothing to lift: says so", async () => {
    const r = await applyCancelUntilWords({ orgId: "org1", mode: "restore", untilDate: null, backFrom: null, dayPhrase: null, lang: "en", now: NOW });
    expect(r).toEqual({ outcome: "cancel-until-no-pause", posted: false, changed: false, note: null, replyText: "There's no break set, so the games are on as usual." });
    expect(breaks.applySeasonBreakWords).not.toHaveBeenCalled();
  });
});

// Review of the range (2026-12-05), items 1, 3 and 4.
describe("the range changed, or interrupted", () => {
  const cancelledAll = () => ALL.map((m) => ({ ...m, status: "CANCELLED" }));
  const ids = (ds: Date[]) => ds.map((d) => d.toISOString().slice(0, 10));

  it("a failure part way: nothing posted and no pause written; the retry posts EVERY date the range has off", async () => {
    core.cancelMatchById.mockImplementation(async (id: string, opts: { mark?: { key: string } }) => {
      if (id === "dec21") throw new Error("db down");
      if (opts?.mark) marks.add(opts.mark.key);
      return { kind: "cancelled", activityName: "Monday Vets", date: vetsMatches().find((m) => m.id === id)!.date, creditedGames: 0 };
    });
    await expect(cancelUntil({ orgId: "org1", untilDate: "2027-01-11", now: NOW })).rejects.toThrow("db down");
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
    expect(dbMock.activity.updateMany).not.toHaveBeenCalled();
    expect([...marks]).toEqual([pauseCancelKey("dec07"), pauseCancelKey("dec14")]);

    // Said again: the two already off stay off, the other two go now.
    core.cancelMatchById.mockClear();
    dbMock.match.findMany.mockResolvedValue(vetsMatches().map((m) => (m.id === "dec07" || m.id === "dec14" ? { ...m, status: "CANCELLED" } : m)));
    core.cancelMatchById.mockImplementation(async (id: string, opts: { mark?: { key: string } }) => {
      if (opts?.mark) marks.add(opts.mark.key);
      return { kind: "cancelled", activityName: "Monday Vets", date: vetsMatches().find((m) => m.id === id)!.date, creditedGames: 0 };
    });
    const r = await cancelUntil({ orgId: "org1", untilDate: "2027-01-11", now: NOW });
    if (r.kind !== "done") throw new Error("not done");
    expect(core.cancelMatchById.mock.calls.map((c) => c[0])).toEqual(["dec21", "dec28"]);
    expect(ids(r.cancelled)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
    expect(dbMock.botJob.create.mock.calls[0][0].data.text).toContain("• Mon 7 Dec\n• Mon 14 Dec\n• Mon 21 Dec\n• Mon 28 Dec");
    expect(dbMock.activity.updateMany).toHaveBeenCalledTimes(1);
  });

  it("shortened (until 11 Jan, then until 21 Dec): the games the range called off after the new day come back, and the post says so", async () => {
    dbMock.activity.findMany.mockResolvedValue([{ ...VETS, pausedUntil: new Date("2027-01-11T00:00:00.000Z") }]);
    dbMock.match.findMany.mockResolvedValue(cancelledAll());
    for (const m of ALL) if (m.id !== "m2027-01-11") marks.add(pauseCancelKey(m.id)); // 11 Jan was cancelled by hand
    const r = await cancelUntil({ orgId: "org1", untilDate: "2026-12-21", now: NOW });
    if (r.kind !== "done") throw new Error(r.kind);
    expect(core.restoreMatchById.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ["m2026-12-28", { announce: false }],
      ["m2027-01-04", { announce: false }],
    ]);
    expect(core.cancelMatchById).not.toHaveBeenCalled();
    expect(ids(r.cancelled)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(ids(r.restored)).toEqual(["2026-12-28", "2027-01-04"]);
    expect(dbMock.activity.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["act-vets"] } }, data: { pausedUntil: new Date("2026-12-21T00:00:00.000Z") } });
    const text = dbMock.botJob.create.mock.calls[0][0].data.text as string;
    expect(text).toContain("Back on:\n• Mon 28 Dec\n• Mon 4 Jan");
    expect(text).toContain("We're back on Mon 28 Dec at 21:00.");
  });

  it("lengthened (until 14 Dec, then until 28 Dec): the extra games are called off and the post lists all four", async () => {
    dbMock.activity.findMany.mockResolvedValue([{ ...VETS, pausedUntil: new Date("2026-12-14T00:00:00.000Z") }]);
    dbMock.match.findMany.mockResolvedValue(vetsMatches().map((m) => (m.id === "dec07" || m.id === "dec14" ? { ...m, status: "CANCELLED" } : m)));
    marks.add(pauseCancelKey("dec07"));
    marks.add(pauseCancelKey("dec14"));
    const r = await cancelUntil({ orgId: "org1", untilDate: "2026-12-28", now: NOW });
    if (r.kind !== "done") throw new Error(r.kind);
    expect(core.cancelMatchById.mock.calls.map((c) => c[0])).toEqual(["dec21", "dec28"]);
    expect(ids(r.cancelled)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
    expect(r.restored).toEqual([]);
  });
});

// Review, items 1 and 6: what any restore does with a range's marks.
describe("afterPauseGameRestored", () => {
  const JAN04 = at("2027-01-04T21:00:00Z");

  it("a game the range called off: its mark goes, so a later cancel by hand is never undone by a lift", async () => {
    await afterPauseGameRestored("m1", NOW);
    expect(dbMock.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: { in: [pauseCancelKey("m1")] } } });
    expect(dbMock.squadMonth.update).not.toHaveBeenCalled();
  });

  it("a monthly list's paused game (not counted when the month opened): counted now, and every whole-month regular covers it, through the coverage writer's own pricing", async () => {
    dbMock.sentNotification.findUnique.mockResolvedValue({ id: "x" });
    dbMock.match.findUnique.mockResolvedValue({ date: JAN04, activity: { orgId: "org1", venue: "Goals", dayOfWeek: 1 } });
    dbMock.squadMonth.findMany.mockResolvedValue([{ id: "month-jan", status: "open", activity: { venue: "Goals", dayOfWeek: 1 } }]);
    dbMock.squadMonth.findUnique.mockResolvedValue({ status: "open", gamesScheduled: 2 });
    dbMock.squadMonthMember.findMany.mockResolvedValue([
      { userId: "u-whole", gamesCovered: 2 },
      { userId: "u-part", gamesCovered: 1 },
    ]);
    coverage.setMonthMemberCoverage.mockResolvedValue({ ok: true, changed: true });
    await afterPauseGameRestored("m-jan04", NOW);
    expect(dbMock.squadMonth.findMany.mock.calls[0][0].where).toMatchObject({ orgId: "org1", monthStart: new Date("2027-01-01T00:00:00.000Z"), status: { not: "closed" } });
    expect(dbMock.squadMonth.update).toHaveBeenCalledWith({ where: { id: "month-jan" }, data: { gamesScheduled: 3 } });
    expect(dbMock.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: { in: [pauseCancelKey("m-jan04"), pauseUncountedKey("m-jan04")] } } });
    expect(coverage.setMonthMemberCoverage.mock.calls).toEqual([[{ squadMonthId: "month-jan", userId: "u-whole", coverage: "whole", now: NOW }]]);
  });

  it("a paused game whose month is closed, or not opened: only the marks go", async () => {
    dbMock.sentNotification.findUnique.mockResolvedValue({ id: "x" });
    dbMock.match.findUnique.mockResolvedValue({ date: JAN04, activity: { orgId: "org1", venue: "Goals", dayOfWeek: 1 } });
    dbMock.squadMonth.findMany.mockResolvedValue([]);
    await afterPauseGameRestored("m-jan04", NOW);
    expect(dbMock.squadMonth.update).not.toHaveBeenCalled();
    expect(dbMock.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: { in: [pauseCancelKey("m-jan04"), pauseUncountedKey("m-jan04")] } } });
    expect(coverage.setMonthMemberCoverage).not.toHaveBeenCalled();
  });
});
