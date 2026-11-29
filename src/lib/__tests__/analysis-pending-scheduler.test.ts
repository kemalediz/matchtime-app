/**
 * A poll whose group posts will be held for analysis (`analysis-hold.ts`,
 * Sutton FC 29 Nov 2026) does not pay for the composer: the 17:00 chase on
 * that poll is never handed out, so its lead is not asked of the model. The
 * next poll, after the Pi's flush, composes it as before.
 *
 * Driven through the real `computeDuePosts` with Prisma and the composer
 * mocked (the pattern of no-double-roster-scheduler.test.ts): NO model call.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Overrides = Record<string, Record<string, (...a: unknown[]) => unknown>>;
const overrides: Overrides = {};

function defaultFor(method: string) {
  if (method === "findMany" || method === "groupBy") return async () => [];
  if (method === "count") return async () => 0;
  if (method === "findFirst" || method === "findUnique") return async () => null;
  return async () => ({});
}

vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get: (_t, model: string) =>
        new Proxy(
          {},
          {
            get: (_t2, method: string) => overrides[model]?.[method] ?? defaultFor(method),
          },
        ),
    },
  ),
}));

const features = {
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
};
vi.mock("@/lib/org-features", () => ({ getOrgFeatures: async () => ({ ...features }) }));

const composeChaseText = vi.fn<(...a: unknown[]) => Promise<string | null>>();
vi.mock("@/lib/message-analyzer", () => ({
  composeChaseText: (...a: unknown[]) => composeChaseText(...a),
}));

import { computeDuePosts } from "@/lib/bot-scheduler";

const GROUP = "447525334985-1607872139@g.us";
const ORG = { id: "org-sutton", whatsappGroupId: GROUP, whatsappBotEnabled: true };
const MATCH_ID = "cmtbrqkw10004009kjw3lrvst";
/** Tue 1 Dec 2026, 21:30 London (GMT). */
const KICKOFF = new Date("2026-12-01T21:30:00.000Z");
/** Sun 29 Nov, 17:00:55 London: the poll that claimed the post. */
const SUN_5PM = new Date("2026-11-29T17:00:55.000Z");

const NAMES = ["Idris Yildiz", "Elvin", "Wasim", "Mustafa Cayir", "Kemal", "David", "Habib", "Saleem", "Elnur Mammadov", "Mojib", "Sait", "Başar"];

function player(name: string, i: number) {
  return {
    id: `att-${i}`,
    userId: `u${i}`,
    status: "CONFIRMED",
    position: i + 1,
    paidAt: null,
    directPendingAt: null,
    user: { id: `u${i}`, name, phoneNumber: null },
  };
}

function setWorld() {
  for (const k of Object.keys(overrides)) delete overrides[k];
  overrides.organisation = { findFirst: async () => ORG };
  overrides.match = {
    findMany: async () => [
      {
        id: MATCH_ID,
        date: KICKOFF,
        status: "UPCOMING",
        maxPlayers: 14,
        isHistorical: false,
        activityId: "tue-7",
        attendanceDeadline: KICKOFF,
        attendances: NAMES.map((n, i) => player(n, i)),
        teamAssignments: [] as unknown[],
        benchConfirmations: [] as unknown[],
        benchSlotOffers: [] as unknown[],
        paymentCredits: [] as unknown[],
        activity: {
          id: "tue-7",
          orgId: ORG.id,
          name: "Tuesday 7-a-side",
          venue: "Goals North Cheam",
          dayOfWeek: 2,
          matchDurationMins: 60,
          sport: { name: "Football 7-a-side", playersPerTeam: 7, teamLabels: null },
          org: { paymentCollectionEnabled: false, paymentHolderId: null, teamLabels: null, language: "en" },
        },
      },
    ],
  };
  overrides.activity = { count: async () => 0 };
}

const evening = (out: Array<{ key: string; text?: string }>) =>
  out.find((i) => i.key === `${MATCH_ID}:evening-update:2026-11-29`);

beforeEach(() => {
  composeChaseText.mockReset();
  composeChaseText.mockResolvedValue("🗓 *Tuesday 7-a-side* needs *2 more*. Say *IN* ⚽\n\n*Playing Tue 1 Dec:*\n1. Idris Yildiz");
  setWorld();
});

describe("the 17:00 post on a poll that will be held for analysis", () => {
  it("is computed without asking the model", async () => {
    const res = await computeDuePosts(GROUP, SUN_5PM, { adminGroup: true }, null, null, { analysisPending: true });
    expect(evening(res?.instructions ?? []), "the post is still due (and is held by the route)").toBeDefined();
    expect(composeChaseText).not.toHaveBeenCalled();
  });

  it("a normal poll asks the model as before", async () => {
    const res = await computeDuePosts(GROUP, SUN_5PM, { adminGroup: true }, null, null, {});
    expect(evening(res?.instructions ?? [])).toBeDefined();
    expect(composeChaseText).toHaveBeenCalledTimes(1);
  });
});
