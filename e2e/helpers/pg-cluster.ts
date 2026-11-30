/**
 * How the embedded test cluster is created, so it stores UTF-8 on every OS.
 *
 * initdb takes the cluster's encoding from the OS locale. macOS and the usual
 * Linux setups give UTF8 already. Windows gives the code page of its locale
 * (WIN1252 for English), which cannot hold an emoji, so the first message
 * with one in it fails its insert. Postgres on Windows accepts UTF8 with any
 * locale, so only the encoding is set and the locale is left alone.
 */

/** Extra initdb flags for a NEW cluster on this platform. */
export function initdbFlagsFor(platform: NodeJS.Platform): string[] {
  return platform === "win32" ? ["--encoding=UTF8"] : [];
}

/** Null when the test database's encoding is fine, else what to do about it.
 *  A cluster created before the flag above keeps its old encoding, because
 *  initdb only runs once per data dir. */
export function clusterEncodingProblem(encoding: string, dataDir: string): string | null {
  // SQL_ASCII (a C-locale cluster on macOS or Linux) stores the bytes as
  // given, so emoji save; only a real single-byte code page breaks.
  if (["UTF8", "SQL_ASCII"].includes(encoding.toUpperCase())) return null;
  return (
    `e2e: the test database is encoded ${encoding}, not UTF8, so any text with an emoji ` +
    `in it fails to save.\n` +
    `  The cluster was created before the harness asked initdb for UTF-8. It holds only ` +
    `the seeded fixture world, rebuilt every run, so delete it and run again:\n` +
    `    ${dataDir}`
  );
}
