/**
 * The one-off distance question's selection (Kemal, 8 Dec 2026 14:17;
 * review of 53d0be50): who is asked, the daily cap, and that the script's
 * SQL pre-filter never lets in anyone the pure rule refuses. Pure.
 */
import { describe, expect, it } from "vitest";
import { POOL_DETAILS, secondAskDue } from "../details-rules";
import {
  DISTANCE_ASK_CANDIDATES_SQL,
  DISTANCE_ASK_CANDIDATES_PARAMS,
  POOL_DISTANCE_ASK,
  distanceAskDue,
  distanceAskRoomToday,
  laterQuestionStillComing,
  type DistanceAskFacts,
} from "../distance-ask-rules";

const DAY = 24 * 3600_000;
const NOW = new Date("2026-12-08T15:00:00Z");
const OLD = new Date(NOW.getTime() - 45 * DAY);
const subsOn = { subMatchInviteDm: true, subBenchOfferDm: true, subTentativeDm: true, subRatingDm: true, subReminderDm: true };
const subsOff = { subMatchInviteDm: false, subBenchOfferDm: false, subTentativeDm: false, subRatingDm: false, subReminderDm: false };

const base: DistanceAskFacts = {
  status: "active",
  consentAt: OLD,
  staffTest: false,
  hasPhone: true,
  maxMiles: 3,
  memberships: [],
  hoursPending: false,
  detailsAnswered: false,
  laterQuestionQueued: false,
  answeredSinceDistanceAsked: false,
  askedSinceDistanceAsked: false,
  distanceAskQueued: false,
  now: NOW,
};

describe("distanceAskDue: who is asked", () => {
  it("an active, consented member on the default 3 miles, never asked, nothing else coming: due", () => {
    expect(distanceAskDue(base)).toBe(true);
  });
  it("not active, no consent, a staff test or no number: never", () => {
    for (const status of ["paused", "stopped", "pending-verify"]) expect(distanceAskDue({ ...base, status })).toBe(false);
    expect(distanceAskDue({ ...base, consentAt: null })).toBe(false);
    expect(distanceAskDue({ ...base, staffTest: true })).toBe(false);
    expect(distanceAskDue({ ...base, hasPhone: false })).toBe(false);
  });
  it("a distance other than the default: he gave one, never", () => {
    for (const maxMiles of [1, 5, 10, 15]) expect(distanceAskDue({ ...base, maxMiles })).toBe(false);
  });
  it("asked or answered since the question carried the distance, or this one queued already: never", () => {
    expect(distanceAskDue({ ...base, answeredSinceDistanceAsked: true })).toBe(false);
    expect(distanceAskDue({ ...base, askedSinceDistanceAsked: true })).toBe(false);
    expect(distanceAskDue({ ...base, distanceAskQueued: true })).toBe(false);
  });

  describe("his club DM opt-out covers him, as pool offers at dispatch (optedOutOfDms)", () => {
    it("every DM category off on a live membership, after his pool consent: never", () => {
      expect(distanceAskDue({ ...base, memberships: [{ ...subsOff, subPrefsUpdatedAt: new Date(OLD.getTime() + DAY) }] })).toBe(false);
      expect(distanceAskDue({ ...base, memberships: [{ ...subsOff, subPrefsUpdatedAt: null }] })).toBe(false);
    });
    it("a pool consent given after the opt-out is his newer word: due", () => {
      expect(distanceAskDue({ ...base, memberships: [{ ...subsOff, subPrefsUpdatedAt: new Date(OLD.getTime() - DAY) }] })).toBe(true);
    });
    it("only some categories off is not the opt-out: due", () => {
      expect(distanceAskDue({ ...base, memberships: [{ ...subsOn, subRatingDm: false, subPrefsUpdatedAt: NOW }] })).toBe(true);
    });
  });

  describe("the daily later question will still ask him (it carries the distance anyway)", () => {
    const young = new Date(NOW.getTime() - 10 * DAY);
    it("consent in the last 30 days, hours pending, not answered, no later question queued: skipped", () => {
      expect(distanceAskDue({ ...base, consentAt: young, hoursPending: true })).toBe(false);
      expect(distanceAskDue({ ...base, consentAt: new Date(NOW.getTime() - DAY), hoursPending: true })).toBe(false);
    });
    it("asked already, answered already, hours given, or older than 30 days: the later question is not coming, so due", () => {
      expect(distanceAskDue({ ...base, consentAt: young, hoursPending: true, laterQuestionQueued: true })).toBe(true);
      expect(distanceAskDue({ ...base, consentAt: young, hoursPending: true, detailsAnswered: true })).toBe(true);
      expect(distanceAskDue({ ...base, consentAt: young, hoursPending: false })).toBe(true);
      expect(distanceAskDue({ ...base, consentAt: OLD, hoursPending: true })).toBe(true);
    });
    it("nobody the later question could still ask is ever sent the one-off, so a distance-only answer never takes the times question away", () => {
      for (let days = 0; days <= 40; days += 0.5) {
        for (const hoursPending of [true, false]) {
          for (const detailsAnswered of [true, false]) {
            for (const laterQuestionQueued of [true, false]) {
              const consentAt = new Date(NOW.getTime() - days * DAY);
              const f = { ...base, consentAt, hoursPending, detailsAnswered, laterQuestionQueued };
              // Any day from now until the later question's window closes.
              for (let ahead = 0; ahead <= 31; ahead++) {
                const later = secondAskDue({ status: "active", consentAt, hoursPending, answered: detailsAnswered, alreadyAsked: laterQuestionQueued, now: new Date(NOW.getTime() + ahead * DAY) });
                if (later) expect(distanceAskDue(f), `${days}d ${hoursPending} ${detailsAnswered} ${laterQuestionQueued} +${ahead}`).toBe(false);
              }
            }
          }
        }
      }
    });
    it("laterQuestionStillComing follows the later question's own window", () => {
      expect(laterQuestionStillComing({ ...base, consentAt: new Date(NOW.getTime() - POOL_DETAILS.secondAskWithinDays * DAY + 3600_000), hoursPending: true })).toBe(true);
      expect(laterQuestionStillComing({ ...base, consentAt: new Date(NOW.getTime() - POOL_DETAILS.secondAskWithinDays * DAY - 3600_000), hoursPending: true })).toBe(false);
    });
  });
});

describe("distanceAskRoomToday: at most POOL_DETAILS.perRun a London day, whatever the runs", () => {
  it("counts today's distance asks already queued", () => {
    expect(distanceAskRoomToday(0)).toBe(POOL_DETAILS.perRun);
    expect(distanceAskRoomToday(25)).toBe(POOL_DETAILS.perRun - 25);
    expect(distanceAskRoomToday(40)).toBe(0);
    expect(distanceAskRoomToday(55)).toBe(0);
  });
});

describe("the script's SQL pre-filter matches distanceAskDue", () => {
  const sql = DISTANCE_ASK_CANDIDATES_SQL.replace(/\s+/g, " ");
  // Each predicate of the SQL, and the fact that, broken, makes the pure rule refuse.
  const pairs: Array<[RegExp, Partial<DistanceAskFacts>]> = [
    [/p\.status = 'active'/, { status: "paused" }],
    [/p\."consentAt" IS NOT NULL/, { consentAt: null }],
    [/p\."staffTest" = false/, { staffTest: true }],
    [/p\."maxMiles" = \$1/, { maxMiles: 5 }],
    [/u\."phoneNumber" IS NOT NULL/, { hasPhone: false }],
  ];
  it("every SQL predicate is one the pure rule also enforces (the SQL never lets in more than the rule)", () => {
    for (const [re, broken] of pairs) {
      expect(sql, String(re)).toMatch(re);
      expect(distanceAskDue({ ...base, ...broken }), String(re)).toBe(false);
    }
  });
  it("the SQL has no other predicate, so it never drops someone the rule would ask", () => {
    const where = sql.slice(sql.indexOf(" WHERE ") + 7, sql.indexOf(" ORDER BY "));
    expect(where.split(/ AND /).length).toBe(pairs.length);
  });
  it("$1 is the default travel distance", () => {
    expect(DISTANCE_ASK_CANDIDATES_PARAMS).toEqual([3]);
  });
  it("the cut-off for 'asked since' is when the question started carrying the distance", () => {
    expect(POOL_DISTANCE_ASK.askedSince.toISOString()).toBe("2026-12-08T12:19:16.000Z");
  });
});
