/**
 * A FORMAT SWITCH THAT ALSO MOVES THE KICKOFF, AND ITS GUESTS (review of
 * 2dd9f081, finding 1). The real switch, the real change DM
 * (`guest-match-change.ts`), the real asks-follow (`partner-ask.ts`) and the
 * real moved-game DM (`partner-guest.ts` `tellGuestsMoved`); the database
 * is a small in-memory stand-in.
 *
 * Tuesday 7-a-side at 20:00, 12 confirmed, switched to 5-a-side at 21:00.
 * The recut keeps the first 10 and benches 11 and 12. Ali (a partner guest,
 * position 2) and Pat (a pool guest, position 3) keep their places; Selim
 * (a partner guest, position 11) is benched. Before T620 the partner
 * sweep told Ali and Selim "the game has moved"; the new DM covers Ali and
 * Pat, and Selim, whom it skips because his place moved, must still get
 * exactly the old moved DM, once.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const KICKOFF_2000 = new Date("2030-01-08T20:00:00Z"); // a Tuesday, London = UTC
const ids = ["m1", "ali", "pat", "m4", "m5", "m6", "m7", "m8", "m9", "m10", "selim", "m12"];

type Row = { id: string; userId: string; status: string; position: number };
const state = vi.hoisted(() => ({
  match: null as null | Record<string, unknown>,
  attendance: [] as Row[],
  ask: null as null | Record<string, unknown>,
  botJobs: [] as Array<Record<string, unknown>>,
  claims: new Set<string>(),
  order: [] as string[],
  txDepth: 0,
}));

const db = vi.hoisted(() => {
  const findAttendance = async (a: { where: { status?: string | { in: string[] }; userId?: { in: string[] } } }) => {
    const st = a.where.status;
    return state.attendance
      .filter((r) => (typeof st === "string" ? r.status === st : st ? st.in.includes(r.status) : true))
      .filter((r) => (a.where.userId ? a.where.userId.in.includes(r.userId) : true))
      .sort((x, y) => x.position - y.position)
      .map((r) => ({ ...r, user: { name: r.userId } }));
  };
  const d: Record<string, unknown> = {
    match: {
      findUnique: async () => state.match,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        state.order.push(state.txDepth > 0 ? "match.update (tx)" : "match.update");
        state.match = { ...state.match!, ...data, maxPlayers: data.maxPlayers ?? state.match!.maxPlayers };
        return state.match;
      },
    },
    activity: {
      findFirst: async () => ({ id: "tue5", orgId: "sutton", time: "21:00", deadlineHours: 0, sport: { name: "Football 5-a-side", playersPerTeam: 5 } }),
    },
    attendance: {
      findMany: findAttendance,
      update: async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
        const r = state.attendance.find((x) => x.id === where.id)!;
        r.status = data.status;
        return r;
      },
    },
    membership: {
      findMany: async (a: { where: Record<string, unknown> }) =>
        a.where.guestMatchId === "match-1"
          ? [
              { userId: "ali", guestFromOrgId: "vets", subMatchInviteDm: true },
              { userId: "pat", guestFromOrgId: null, subMatchInviteDm: true },
              { userId: "selim", guestFromOrgId: "vets", subMatchInviteDm: true },
            ]
          : [],
    },
    user: { findMany: async () => ids.map((u, i) => ({ id: u, phoneNumber: `+4477009000${String(i).padStart(2, "0")}` })) },
    organisation: {
      findMany: async () => [{ id: "vets", language: "en" }],
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === "sutton"
          ? { id: "sutton", name: "Sutton Football Club", partnerAskCutoffHours: null, quietHoursEnabled: false, quietHoursFrom: null, quietHoursTo: null }
          : { id: "vets", name: "Vets", language: "en" },
    },
    partnerAsk: {
      findMany: async () => (state.ask && ["posted", "open"].includes(state.ask.status as string) ? [state.ask] : []),
      findUnique: async () => (state.ask ? { ...state.ask, match: { date: (state.match as { date: Date }).date } } : null),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        state.order.push(state.txDepth > 0 ? "asks follow (tx)" : "asks follow");
        state.ask = { ...state.ask!, ...data };
        return { count: 1 };
      },
    },
    sentNotification: {
      findMany: async () => [],
      findUnique: async () => null,
      create: async ({ data }: { data: { key: string } }) => {
        if (state.claims.has(data.key)) throw Object.assign(new Error("unique"), { code: "P2002" });
        state.claims.add(data.key);
        return data;
      },
      deleteMany: async () => ({ count: 0 }),
    },
    botJob: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.botJobs.push(data);
        return { id: `bj${state.botJobs.length}` };
      },
    },
  };
  d.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => {
    state.txDepth++;
    try {
      return await fn(d);
    } finally {
      state.txDepth--;
    }
  };
  return d;
});
vi.mock("../db", () => ({ db }));
vi.mock("../attendance-events", () => ({ recordAttendanceEvent: vi.fn() }));
vi.mock("../admin-channel", () => ({ sendAdminNotice: vi.fn() }));
const platform = vi.hoisted(() => ({ queuePlatformDm: vi.fn(async (..._a: unknown[]) => ({ id: "pj", channel: "baileys" })), cancelQueuedPlatformDms: vi.fn() }));
vi.mock("../platform-jobs", () => platform);
vi.mock("../pool/languages", () => ({ poolLanguagesOf: async () => new Map() }));
vi.mock("../guest-dm-out-route", () => ({ dmOutReachesGuestMatch: async () => true }));

import { switchMatchToActivity } from "../activity-format-switch";

beforeEach(() => {
  vi.clearAllMocks();
  state.match = {
    id: "match-1",
    date: KICKOFF_2000,
    maxPlayers: 14,
    status: "UPCOMING",
    isHistorical: false,
    activity: {
      id: "tue7",
      orgId: "sutton",
      time: "20:00",
      venue: "Goals North Cheam",
      sport: { name: "Football 7-a-side", playersPerTeam: 7 },
      org: { name: "Sutton Football Club", language: "en", listAnnouncer: null },
    },
  };
  state.attendance = ids.map((u, i) => ({ id: `a-${u}`, userId: u, status: "CONFIRMED", position: i + 1 }));
  state.ask = {
    id: "ask1",
    matchId: "match-1",
    askerOrgId: "sutton",
    partnerOrgId: "vets",
    status: "posted",
    closesAt: KICKOFF_2000,
    volunteerUserIds: ["ali", "selim"],
  };
  state.botJobs = [];
  state.claims = new Set();
  state.order = [];
});

const dmsTo = (phoneIndex: number) => state.botJobs.filter((j) => j.kind === "dm" && j.phone === `4477009000${String(phoneIndex).padStart(2, "0")}`);

describe("7-a-side 20:00 to 5-a-side 21:00, a confirmed partner guest benched by the recut", () => {
  it("Selim (benched) gets the old moved DM once; Ali and Pat (unmoved) get only the new change DM", async () => {
    await switchMatchToActivity({ matchId: "match-1", newActivityId: "tue5", actorUserId: "admin" });
    expect(state.attendance.find((r) => r.userId === "selim")!.status).toBe("BENCH");

    const selim = dmsTo(ids.indexOf("selim"));
    expect(selim).toHaveLength(1);
    expect(selim[0].text).toContain("has moved");
    expect(selim[0].orgId).toBe("vets");

    const ali = dmsTo(ids.indexOf("ali"));
    expect(ali).toHaveLength(1);
    expect(ali[0].text).toContain("🔁 Change to your game with *Sutton Football Club*");
    expect(ali[0].text).toContain("is now *5-a-side*, kickoff *21:00* (was 7-a-side at 20:00)");

    expect(platform.queuePlatformDm).toHaveBeenCalledTimes(1);
    expect(platform.queuePlatformDm.mock.calls[0][0]).toMatchObject({ phone: `+4477009000${String(ids.indexOf("pat")).padStart(2, "0")}`, purpose: "guest-match-change" });
  });

  it("the asks follow the new kickoff in the same transaction as the date write (finding 4)", async () => {
    await switchMatchToActivity({ matchId: "match-1", newActivityId: "tue5", actorUserId: "admin" });
    expect(state.order.slice(0, 2)).toEqual(["match.update (tx)", "asks follow (tx)"]);
    expect((state.ask as { closesAt: Date }).closesAt).toEqual(new Date("2030-01-08T21:00:00Z"));
  });
});
