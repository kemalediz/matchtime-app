// Make node-pg read and write `timestamp without time zone` as UTC (T604
// review, 14 Dec 2026).
//
// Prisma stores every DateTime as `timestamp(3)` WITHOUT a time zone, holding
// UTC. node-pg, left alone, does both conversions in the machine's LOCAL zone:
// a Date parameter is sent as local time with an offset, which Postgres drops
// when casting to `timestamp`, and a result is parsed as local time. On a
// machine in Europe/London that is right in winter and an hour out from late
// March to late October. This fixes both directions, whatever TZ says.

const TIMESTAMP_OID = 1114;

/** "2026-07-01 09:00:00.123" (UTC wall time) as a Date. */
export function parseUtcTimestamp(s) {
  return s === null ? null : new Date(`${s.replace(" ", "T")}Z`);
}

/**
 * Configure a pg module (the default export of "pg") for UTC timestamps.
 * @param {any} pg
 */
export function useUtcTimestamps(pg) {
  pg.types.setTypeParser(TIMESTAMP_OID, parseUtcTimestamp);
  pg.defaults.parseInputDatesAsUTC = true;
  return pg;
}
