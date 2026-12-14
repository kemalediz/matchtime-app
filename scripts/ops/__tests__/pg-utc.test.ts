import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs ops script, no types
import { parseUtcTimestamp, useUtcTimestamps } from "../pg-utc.mjs";

const require = createRequire(import.meta.url);
const pg = require("pg");
const { prepareValue } = require("pg/lib/utils");

const TZ0 = process.env.TZ;
afterEach(() => {
  process.env.TZ = TZ0;
  pg.defaults.parseInputDatesAsUTC = false;
});

describe("UTC timestamps on a Europe/London machine in summer", () => {
  it("without the fix node-pg is an hour out (the bug)", () => {
    process.env.TZ = "Europe/London";
    pg.defaults.parseInputDatesAsUTC = false;
    const sent = prepareValue(new Date("2026-07-01T09:00:00.000Z"));
    expect(sent).toBe("2026-07-01T10:00:00.000+01:00"); // Postgres drops the +01:00 on a timestamp column
  });

  it("with the fix a Date parameter is sent as UTC and a result is read as UTC", () => {
    process.env.TZ = "Europe/London";
    useUtcTimestamps(pg);
    expect(prepareValue(new Date("2026-07-01T09:00:00.000Z"))).toBe("2026-07-01T09:00:00.000+00:00");
    const parse = pg.types.getTypeParser(1114);
    expect(parse("2026-07-01 09:00:00.123").toISOString()).toBe("2026-07-01T09:00:00.123Z");
    expect(parseUtcTimestamp("2026-12-14 09:47:27").toISOString()).toBe("2026-12-14T09:47:27.000Z");
    expect(parseUtcTimestamp(null)).toBeNull();
  });
});
