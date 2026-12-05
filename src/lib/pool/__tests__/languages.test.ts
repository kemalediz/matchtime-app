/**
 * Pool languages for a list of people, read by the pool's own code so a
 * caller outside src/lib/pool never names the pool's tables (source-guard).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({ poolProfile: { findMany: vi.fn() } }));
vi.mock("../../db", () => ({ db: dbMock }));

import { poolLanguagesOf } from "../languages";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("poolLanguagesOf", () => {
  it("reads each person's pool language, by user id, in one query", async () => {
    dbMock.poolProfile.findMany.mockResolvedValue([
      { userId: "pat", language: "tr" },
      { userId: "sam", language: "en" },
    ]);
    const langs = await poolLanguagesOf(["pat", "sam", "ali"]);
    expect(dbMock.poolProfile.findMany).toHaveBeenCalledTimes(1);
    expect(dbMock.poolProfile.findMany).toHaveBeenCalledWith({ where: { userId: { in: ["pat", "sam", "ali"] } }, select: { userId: true, language: true } });
    expect(langs).toEqual(
      new Map([
        ["pat", "tr"],
        ["sam", "en"],
      ]),
    );
  });

  it("someone with no pool profile has no entry (the caller falls back)", async () => {
    dbMock.poolProfile.findMany.mockResolvedValue([]);
    const langs = await poolLanguagesOf(["ali"]);
    expect(langs.has("ali")).toBe(false);
    expect(langs.size).toBe(0);
  });
});
