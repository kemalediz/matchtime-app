// Imported FIRST by the ops scripts that read prod: the process runs in UTC,
// so nothing (node-pg included) converts a `timestamp without time zone`
// through Europe/London. pg-utc.mjs fixes node-pg explicitly as well.
process.env.TZ = "UTC";
